package fr.billetterie.booking;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/** Requêtes et réponses JSON de l'API. Les montants sont en centimes d'euro. */
public final class Booking {

    private Booking() {
    }

    /**
     * PENDING : places bloquées le temps de payer (jusqu'à {@code expiresAt}). CONFIRMED : payée.
     * EXPIRED : pas payée à temps, places remises en vente. CANCELLED : annulée par le client.
     */
    public enum Status {
        PENDING, CONFIRMED, CANCELLED, EXPIRED
    }

    public record BookingRequest(
            @NotNull UUID performanceId,
            @NotEmpty @Size(max = 10) List<@Valid @NotNull TicketRequest> tickets,
            @NotNull @Valid Customer customer) {
    }

    /** {@code tier} est le nom d'un tarif de la représentation, tel que le catalogue le donne. */
    public record TicketRequest(@NotBlank @Size(max = 100) String tier, @Min(1) @Max(100) int quantity) {
    }

    public record Customer(
            @NotBlank @Size(max = 100) String name,
            @NotBlank @Email @Size(max = 254) String email,
            /** Facultatif ; transmis à Stripe avec le nom et l'e-mail. */
            @Pattern(regexp = "^\\s*\\+?[0-9][0-9 .()-]{5,24}\\s*$", message = "Numéro de téléphone invalide")
            String phone) {
    }

    public record BookingView(
            String reference,
            Status status,
            PerformanceSummary performance,
            String customerName,
            String customerPhone,
            List<Ticket> tickets,
            int totalCents,
            OffsetDateTime createdAt,
            OffsetDateTime expiresAt,
            OffsetDateTime confirmedAt,
            OffsetDateTime cancelledAt) {
    }

    public record PerformanceSummary(
            UUID id, String eventSlug, String eventTitle, OffsetDateTime startsAt, String venue, String city) {
    }

    public record Ticket(String tier, int quantity, int unitPriceCents) {
    }

    /** {@code held} : places bloquées par des réservations en attente de paiement, déjà retirées de {@code remaining}. */
    public record Availability(UUID performanceId, int capacity, int remaining, int held) {
    }
}
