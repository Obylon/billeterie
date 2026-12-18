package fr.billetterie.booking;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import fr.billetterie.booking.Booking.Availability;
import fr.billetterie.booking.Booking.BookingRequest;
import fr.billetterie.booking.Booking.BookingView;
import fr.billetterie.booking.Booking.PerformanceSummary;
import fr.billetterie.booking.Booking.Status;
import fr.billetterie.booking.Booking.Ticket;
import fr.billetterie.booking.Booking.TicketRequest;
import fr.billetterie.booking.CatalogClient.PerformanceInfo;
import fr.billetterie.booking.CatalogClient.PriceTier;

@Service
public class BookingService {

    private static final Logger log = LoggerFactory.getLogger(BookingService.class);

    /** Sans 0/O ni 1/I/L : une référence se lit et se dicte sans ambiguïté. */
    private static final char[] REFERENCE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789".toCharArray();
    private static final int REFERENCE_LENGTH = 8;

    private final BookingRepository repository;
    private final CatalogClient catalog;
    private final TransactionTemplate transaction;
    private final NotificationClient notifications;
    private final Clock clock;
    private final int maxTickets;
    private final Duration hold;
    private final Duration grace;
    private final SecureRandom random = new SecureRandom();
    private final MeterRegistry metrics;

    /**
     * @param hold durée pendant laquelle les places sont bloquées pour laisser le temps de payer
     * @param grace délai ajouté avant de remettre les places en vente : un paiement validé à la
     *        dernière seconde chez Stripe a le temps d'être confirmé par le service de paiement
     */
    public BookingService(BookingRepository repository, CatalogClient catalog, TransactionTemplate transaction,
            NotificationClient notifications, Clock clock, @Value("${booking.max-tickets}") int maxTickets,
            @Value("${booking.hold}") Duration hold, @Value("${booking.expiry-grace}") Duration grace,
            MeterRegistry metrics) {
        this.repository = repository;
        this.catalog = catalog;
        this.transaction = transaction;
        this.notifications = notifications;
        this.clock = clock;
        this.maxTickets = maxTickets;
        this.hold = hold;
        this.grace = grace;
        this.metrics = metrics;
        // Chaque compteur existe à 0 dès le démarrage : sinon Prometheus le découvre déjà à 1 (ou 2 places)
        // et increase() ne compte pas ce premier événement.
        for (String event : List.of("held", "confirmed", "cancelled", "expired")) {
            metrics.counter("billetterie.bookings", "event", event);
            metrics.counter("billetterie.seats", "event", event);
        }
    }

    /**
     * Compte un événement de réservation pour la supervision (billetterie_bookings_total et
     * billetterie_seats_total dans Prometheus) : places bloquées, payées, annulées, expirées.
     */
    private void count(String event, int seats) {
        metrics.counter("billetterie.bookings", "event", event).increment();
        metrics.counter("billetterie.seats", "event", event).increment(seats);
    }

    public BookingView book(BookingRequest request) {
        // Le catalogue est interrogé avant la transaction : aucune connexion à la base n'attend sa réponse.
        PerformanceInfo performance = catalog.performance(request.performanceId())
                .orElseThrow(() -> unprocessable("Représentation introuvable"));
        if (!performance.startsAt().isAfter(OffsetDateTime.now(clock))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "La représentation a déjà commencé");
        }

        List<Ticket> tickets = price(request.tickets(), performance.prices());
        int quantity = tickets.stream().mapToInt(Ticket::quantity).sum();
        if (quantity > maxTickets) {
            throw unprocessable("Au plus " + maxTickets + " places par réservation");
        }
        int total = tickets.stream().mapToInt(t -> t.quantity() * t.unitPriceCents()).sum();
        PerformanceSummary summary = new PerformanceSummary(performance.id(), performance.eventSlug(),
                performance.eventTitle(), performance.startsAt(), performance.venue().name(),
                performance.venue().city());
        String name = request.customer().name().strip();
        String email = request.customer().email().strip();
        String phone = request.customer().phone() == null || request.customer().phone().isBlank()
                ? null
                : request.customer().phone().strip();

        String reference = transaction.execute(status -> {
            repository.syncCapacity(performance.id(), performance.capacity());
            if (!repository.reserve(performance.id(), quantity)) {
                int remaining = Math.max(performance.capacity() - repository.booked(performance.id()), 0);
                throw new ResponseStatusException(HttpStatus.CONFLICT, remaining == 0
                        ? "Complet"
                        : "Plus assez de places : " + remaining + " restante" + (remaining > 1 ? "s" : ""));
            }
            OffsetDateTime expiresAt = OffsetDateTime.now(clock).plus(hold);
            return insertWithUniqueReference(summary, name, email, phone, total, expiresAt, tickets);
        });
        count("held", quantity);
        // Pas d'e-mail ici : les places sont seulement bloquées. Il part quand le paiement confirme la réservation.
        return repository.find(reference).orElseThrow().view();
    }

    /**
     * Confirme une réservation payée (appelé par le service de paiement). Confirmer deux fois ne change rien.
     * Refusée (409) si la réservation est annulée ou si ses places ont déjà été remises en vente :
     * le service de paiement rembourse alors le client.
     */
    public BookingView confirm(String reference) {
        boolean[] confirmedNow = {false};
        String[] email = {null};
        BookingView confirmed = transaction.execute(status -> {
            BookingRepository.Stored booking = repository.findForUpdate(reference)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Réservation introuvable"));
            switch (booking.view().status()) {
                case CONFIRMED -> {
                    return booking.view();
                }
                case PENDING -> {
                    repository.confirm(booking.id(), OffsetDateTime.now(clock));
                    confirmedNow[0] = true;
                    email[0] = booking.email();
                    return repository.find(reference).orElseThrow().view();
                }
                case EXPIRED -> throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "Délai de paiement dépassé : les places ont été remises en vente");
                default -> throw new ResponseStatusException(HttpStatus.CONFLICT, "Réservation annulée");
            }
        });
        if (confirmedNow[0]) {
            count("confirmed", seats(confirmed));
            notifications.bookingConfirmed(confirmed, email[0]);
        }
        return confirmed;
    }

    /** Remet en vente les places des réservations non payées à temps. Toutes les 10 secondes. */
    @Scheduled(fixedDelayString = "${booking.expiry-sweep:10s}", initialDelayString = "${booking.expiry-sweep:10s}")
    public void expireHolds() {
        OffsetDateTime before = OffsetDateTime.now(clock).minus(grace);
        List<UUID> expired;
        do {
            expired = transaction.execute(status -> repository.expire(before, 100));
            if (!expired.isEmpty()) {
                metrics.counter("billetterie.bookings", "event", "expired").increment(expired.size());
                log.info("{} réservation(s) non payée(s) à temps : places remises en vente", expired.size());
            }
        } while (expired.size() == 100);
    }

    /** La réservation, si l'adresse e-mail est celle de la réservation : la référence seule ne suffit pas. */
    public BookingView find(String reference, String email) {
        return owned(repository.find(reference), email).view();
    }

    /**
     * La réservation sans vérifier l'e-mail : pour le contrôle des billets à l'entrée (fonction ticket).
     * Servie sous /internal, que la gateway n'expose pas.
     */
    public BookingView findForCheck(String reference) {
        return repository.find(reference)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Réservation introuvable"))
                .view();
    }

    /** Annule et rend les places. Annuler une réservation déjà annulée ne change rien. */
    public BookingView cancel(String reference, String email) {
        boolean[] cancelledNow = {false};
        int[] released = {0};
        BookingView cancelled = transaction.execute(status -> {
            BookingRepository.Stored booking = owned(repository.findForUpdate(reference), email);
            BookingView view = booking.view();
            if (view.status() == Status.CANCELLED || view.status() == Status.EXPIRED) {
                return view;
            }
            OffsetDateTime now = OffsetDateTime.now(clock);
            if (!view.performance().startsAt().isAfter(now)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "La représentation a déjà commencé");
            }
            repository.cancel(booking.id(), now);
            released[0] = seats(view);
            repository.release(view.performance().id(), released[0]);
            // Pas d'e-mail pour des places seulement bloquées : le client vient lui-même de les libérer.
            cancelledNow[0] = view.status() == Status.CONFIRMED;
            return repository.find(reference).orElseThrow().view();
        });
        if (released[0] > 0) {
            count("cancelled", released[0]);
        }
        if (cancelledNow[0]) {
            notifications.bookingCancelled(cancelled, email.strip());
        }
        return cancelled;
    }

    public Availability availability(UUID performanceId) {
        PerformanceInfo performance = catalog.performance(performanceId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Représentation introuvable"));
        int remaining = Math.max(performance.capacity() - repository.booked(performanceId), 0);
        return new Availability(performanceId, performance.capacity(), remaining, repository.held(performanceId));
    }

    private static int seats(BookingView booking) {
        return booking.tickets().stream().mapToInt(Ticket::quantity).sum();
    }

    /** Regroupe les lignes d'un même tarif et leur donne le prix du catalogue : le client n'envoie jamais de prix. */
    private static List<Ticket> price(List<TicketRequest> requested, List<PriceTier> tiers) {
        Map<String, Integer> quantities = new LinkedHashMap<>();
        for (TicketRequest ticket : requested) {
            quantities.merge(ticket.tier().strip(), ticket.quantity(), Integer::sum);
        }
        return quantities.entrySet().stream()
                .map(entry -> new Ticket(entry.getKey(), entry.getValue(), tiers.stream()
                        .filter(tier -> tier.name().equals(entry.getKey()))
                        .findFirst()
                        .orElseThrow(() -> unprocessable("Tarif inconnu pour cette représentation : " + entry.getKey()))
                        .amountCents()))
                .toList();
    }

    private String insertWithUniqueReference(PerformanceSummary performance, String name, String email,
            String phone, int total, OffsetDateTime expiresAt, List<Ticket> tickets) {
        for (int attempt = 0; ; attempt++) {
            String reference = newReference();
            try {
                repository.insert(reference, performance, name, email, phone, total, expiresAt, tickets);
                return reference;
            }
            catch (DuplicateKeyException ex) {
                if (attempt == 2) {
                    throw ex;
                }
            }
        }
    }

    private String newReference() {
        char[] chars = new char[REFERENCE_LENGTH];
        for (int i = 0; i < chars.length; i++) {
            chars[i] = REFERENCE_ALPHABET[random.nextInt(REFERENCE_ALPHABET.length)];
        }
        return new String(chars);
    }

    private static BookingRepository.Stored owned(Optional<BookingRepository.Stored> booking, String email) {
        return booking
                .filter(b -> email != null && b.email().equalsIgnoreCase(email.strip()))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Réservation introuvable"));
    }

    private static ResponseStatusException unprocessable(String reason) {
        return new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, reason);
    }
}
