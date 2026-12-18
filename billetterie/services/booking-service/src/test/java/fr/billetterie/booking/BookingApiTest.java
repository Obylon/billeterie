package fr.billetterie.booking;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.is;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.stream.IntStream;

import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

import fr.billetterie.booking.Booking.BookingRequest;
import fr.billetterie.booking.Booking.Customer;
import fr.billetterie.booking.Booking.TicketRequest;
import fr.billetterie.booking.CatalogClient.PerformanceInfo;
import fr.billetterie.booking.CatalogClient.PriceTier;
import fr.billetterie.booking.CatalogClient.Venue;

/** Parcourt l'API sur un vrai PostgreSQL ; le catalogue est simulé. Nécessite Docker. */
@SpringBootTest
@AutoConfigureMockMvc
@Testcontainers
class BookingApiTest {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17-alpine");

    @Autowired
    MockMvc mvc;

    @Autowired
    BookingService service;

    @Autowired
    JdbcClient jdbc;

    @MockitoBean
    CatalogClient catalog;

    @MockitoBean
    NotificationClient notifications;

    /** Une nouvelle représentation par test : les places vendues ne se mélangent pas d'un test à l'autre. */
    UUID performance;

    @BeforeEach
    void newPerformance() {
        performance = UUID.randomUUID();
        stubPerformance(performance, OffsetDateTime.now().plusDays(3), 5);
    }

    @Test
    void booksWithCatalogPricesAndFindsTheBookingBack() throws Exception {
        String body = mvc.perform(post("/api/booking/bookings").contentType(MediaType.APPLICATION_JSON).content("""
                {"performanceId": "%s",
                 "tickets": [{"tier": "Tarif plein", "quantity": 2}, {"tier": "Tarif réduit", "quantity": 1},
                             {"tier": "Tarif plein", "quantity": 1}],
                 "customer": {"name": "Ada Martin", "email": "ada@example.org", "phone": " +33 6 12 34 56 78 "}}
                """.formatted(performance)))
                .andExpect(status().isCreated())
                .andExpect(header().exists("Location"))
                .andExpect(jsonPath("$.status", is("PENDING")))
                .andExpect(jsonPath("$.expiresAt").exists())
                .andExpect(jsonPath("$.tickets", hasSize(2)))
                .andExpect(jsonPath("$.totalCents", is(3 * 4200 + 1800)))
                .andExpect(jsonPath("$.performance.eventTitle", is("Le Dernier Métro fantôme")))
                .andReturn().getResponse().getContentAsString();
        String reference = JsonPath.read(body, "$.reference");
        // Places seulement bloquées : pas encore d'e-mail.
        verify(notifications, never()).bookingConfirmed(any(), any());
        mvc.perform(get("/api/booking/performances/{id}/availability", performance))
                .andExpect(jsonPath("$.remaining", is(1)))
                .andExpect(jsonPath("$.held", is(4)));

        // Le service de paiement confirme ; une seconde confirmation ne change rien.
        for (int i = 0; i < 2; i++) {
            mvc.perform(post("/internal/bookings/{ref}/confirm", reference.toLowerCase()))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status", is("CONFIRMED")))
                    .andExpect(jsonPath("$.confirmedAt").exists());
        }
        verify(notifications, times(1)).bookingConfirmed(argThat(b -> b.reference().equals(reference)), eq("ada@example.org"));

        mvc.perform(get("/api/booking/bookings/{ref}", reference).param("email", "ADA@example.org"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.customerName", is("Ada Martin")))
                .andExpect(jsonPath("$.customerPhone", is("+33 6 12 34 56 78")));
        mvc.perform(get("/api/booking/bookings/{ref}", reference).param("email", "autre@example.org"))
                .andExpect(status().isNotFound());
        // Route interne du contrôle des billets : sans e-mail.
        mvc.perform(get("/internal/bookings/{ref}", reference.toLowerCase()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.customerName", is("Ada Martin")));
        mvc.perform(get("/internal/bookings/{ref}", "INCONNU2")).andExpect(status().isNotFound());
        mvc.perform(get("/api/booking/performances/{id}/availability", performance))
                .andExpect(jsonPath("$.remaining", is(1)))
                .andExpect(jsonPath("$.held", is(0)));
    }

    @Test
    void countsBookingEventsForMonitoring() throws Exception {
        String reference = book(3);
        service.confirm(reference);
        mvc.perform(delete("/api/booking/bookings/{ref}", reference).param("email", "ada@example.org"));
        mvc.perform(get("/actuator/prometheus"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("billetterie_bookings_total{application=\"booking-service\",event=\"held\"}")))
                .andExpect(content().string(containsString("billetterie_seats_total{application=\"booking-service\",event=\"confirmed\"}")))
                .andExpect(content().string(containsString("billetterie_seats_total{application=\"booking-service\",event=\"cancelled\"}")));
    }

    @Test
    void refusesWhenNotEnoughSeatsLeft() throws Exception {
        book(4);
        mvc.perform(post("/api/booking/bookings").contentType(MediaType.APPLICATION_JSON).content(request(2)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail", is("Plus assez de places : 1 restante")));
    }

    @Test
    void cancellingGivesSeatsBackOnce() throws Exception {
        String reference = book(5);
        service.confirm(reference);
        for (int i = 0; i < 2; i++) {
            mvc.perform(delete("/api/booking/bookings/{ref}", reference).param("email", "ada@example.org"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status", is("CANCELLED")));
        }
        mvc.perform(get("/api/booking/performances/{id}/availability", performance))
                .andExpect(jsonPath("$.remaining", is(5)));
        verify(notifications, times(1)).bookingCancelled(argThat(b -> b.reference().equals(reference)), eq("ada@example.org"));
    }

    @Test
    void releasingHeldSeatsSendsNoEmail() throws Exception {
        String reference = book(2);
        mvc.perform(delete("/api/booking/bookings/{ref}", reference).param("email", "ada@example.org"))
                .andExpect(jsonPath("$.status", is("CANCELLED")));
        mvc.perform(get("/api/booking/performances/{id}/availability", performance))
                .andExpect(jsonPath("$.remaining", is(5)));
        verify(notifications, never()).bookingCancelled(any(), any());
    }

    @Test
    void unpaidHoldsExpireAndGiveSeatsBack() throws Exception {
        String late = book(3);
        String onTime = book(1);
        // Délai dépassé depuis plus longtemps que la marge (1 min) : la réservation doit expirer.
        jdbc.sql("UPDATE booking SET expires_at = now() - interval '2 minutes' WHERE reference = :ref")
                .param("ref", late).update();
        // Délai tout juste dépassé : encore dans la marge, le paiement de dernière seconde peut arriver.
        jdbc.sql("UPDATE booking SET expires_at = now() - interval '10 seconds' WHERE reference = :ref")
                .param("ref", onTime).update();

        service.expireHolds();

        mvc.perform(get("/api/booking/bookings/{ref}", late).param("email", "ada@example.org"))
                .andExpect(jsonPath("$.status", is("EXPIRED")));
        mvc.perform(get("/api/booking/performances/{id}/availability", performance))
                .andExpect(jsonPath("$.remaining", is(4)))
                .andExpect(jsonPath("$.held", is(1)));
        mvc.perform(post("/internal/bookings/{ref}/confirm", late))
                .andExpect(status().isConflict());
        mvc.perform(post("/internal/bookings/{ref}/confirm", onTime))
                .andExpect(jsonPath("$.status", is("CONFIRMED")));
        // Annuler une réservation expirée ne rend pas les places une seconde fois.
        mvc.perform(delete("/api/booking/bookings/{ref}", late).param("email", "ada@example.org"))
                .andExpect(jsonPath("$.status", is("EXPIRED")));
        mvc.perform(get("/api/booking/performances/{id}/availability", performance))
                .andExpect(jsonPath("$.remaining", is(4)));
    }

    @Test
    void neverSellsMoreThanTheCapacityUnderConcurrency() throws Exception {
        BookingRequest one = new BookingRequest(performance, List.of(new TicketRequest("Tarif plein", 1)),
                new Customer("Ada Martin", "ada@example.org", null));
        Callable<Boolean> attempt = () -> {
            try {
                service.book(one);
                return true;
            }
            catch (ResponseStatusException ex) {
                return false;
            }
        };
        try (var pool = Executors.newFixedThreadPool(8)) {
            long sold = pool.invokeAll(IntStream.range(0, 20).mapToObj(i -> attempt).toList()).stream()
                    .filter(future -> future.resultNow())
                    .count();
            assertThat(sold).isEqualTo(5);
        }
    }

    @Test
    void rejectsInvalidBookings() throws Exception {
        mvc.perform(post("/api/booking/bookings").contentType(MediaType.APPLICATION_JSON).content("""
                {"performanceId": "%s", "tickets": [{"tier": "Tarif VIP", "quantity": 1}],
                 "customer": {"name": "Ada", "email": "ada@example.org"}}
                """.formatted(performance)))
                .andExpect(status().isUnprocessableContent());
        mvc.perform(post("/api/booking/bookings").contentType(MediaType.APPLICATION_JSON).content("""
                {"performanceId": "%s", "tickets": [], "customer": {"name": "Ada", "email": "pas-un-email"}}
                """.formatted(performance)))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/api/booking/bookings").contentType(MediaType.APPLICATION_JSON).content("""
                {"performanceId": "%s", "tickets": [{"tier": "Tarif plein", "quantity": 1}],
                 "customer": {"name": "Ada", "email": "ada@example.org", "phone": "appelle-moi"}}
                """.formatted(performance)))
                .andExpect(status().isBadRequest());

        UUID unknown = UUID.randomUUID();
        when(catalog.performance(unknown)).thenReturn(Optional.empty());
        mvc.perform(post("/api/booking/bookings").contentType(MediaType.APPLICATION_JSON)
                        .content(request(1).replace(performance.toString(), unknown.toString())))
                .andExpect(status().isUnprocessableContent());

        UUID past = UUID.randomUUID();
        stubPerformance(past, OffsetDateTime.now().minusHours(1), 5);
        mvc.perform(post("/api/booking/bookings").contentType(MediaType.APPLICATION_JSON)
                        .content(request(1).replace(performance.toString(), past.toString())))
                .andExpect(status().isConflict());
    }

    @Test
    void answersServiceUnavailableWhenTheCatalogIsDown() throws Exception {
        when(catalog.performance(any())).thenThrow(
                new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Catalogue indisponible"));
        mvc.perform(post("/api/booking/bookings").contentType(MediaType.APPLICATION_JSON).content(request(1)))
                .andExpect(status().isServiceUnavailable());
    }

    private String book(int quantity) throws Exception {
        String body = mvc.perform(post("/api/booking/bookings").contentType(MediaType.APPLICATION_JSON)
                        .content(request(quantity)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return JsonPath.read(body, "$.reference");
    }

    private String request(int quantity) {
        return """
                {"performanceId": "%s", "tickets": [{"tier": "Tarif plein", "quantity": %d}],
                 "customer": {"name": "Ada Martin", "email": "ada@example.org"}}
                """.formatted(performance, quantity);
    }

    private void stubPerformance(UUID id, OffsetDateTime startsAt, int capacity) {
        when(catalog.performance(id)).thenReturn(Optional.of(new PerformanceInfo(id, "le-dernier-metro-fantome",
                "Le Dernier Métro fantôme", startsAt,
                new Venue("Théâtre du Passage", "4 rue des Trois-Clés", "Paris"), capacity,
                List.of(new PriceTier("Tarif plein", 4200), new PriceTier("Tarif réduit", 1800)))));
    }
}
