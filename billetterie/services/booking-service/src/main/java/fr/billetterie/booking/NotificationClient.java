package fr.billetterie.booking;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import fr.billetterie.booking.Booking.BookingView;
import jakarta.annotation.PreDestroy;

/**
 * Prévient le service de notifications, sans attendre sa réponse : un e-mail perdu ne doit jamais
 * faire échouer une réservation. Sans {@code NOTIFICATION_URL}, rien n'est envoyé.
 */
@Component
public class NotificationClient {

    private static final Logger log = LoggerFactory.getLogger(NotificationClient.class);

    private final RestClient rest;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();

    public NotificationClient(@Value("${notification.url:}") String url) {
        if (url.isBlank()) {
            this.rest = null;
            return;
        }
        HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(http);
        factory.setReadTimeout(Duration.ofSeconds(3));
        this.rest = RestClient.builder().baseUrl(url).requestFactory(factory).build();
    }

    public void bookingConfirmed(BookingView booking, String email) {
        send("booking-confirmed", email, booking);
    }

    public void bookingCancelled(BookingView booking, String email) {
        send("booking-cancelled", email, booking);
    }

    private void send(String template, String email, BookingView booking) {
        if (rest == null) {
            return;
        }
        Map<String, Object> data = Map.of(
                "reference", booking.reference(),
                "customerName", booking.customerName(),
                "eventTitle", booking.performance().eventTitle(),
                "startsAt", booking.performance().startsAt().toInstant().toString(),
                "venue", booking.performance().venue(),
                "city", booking.performance().city(),
                "tickets", booking.tickets(),
                "totalCents", booking.totalCents());
        executor.execute(() -> {
            try {
                rest.post().uri("/notifications").contentType(MediaType.APPLICATION_JSON)
                        .body(Map.of("template", template, "to", email, "data", data))
                        .retrieve().toBodilessEntity();
            }
            catch (RuntimeException ex) {
                log.warn("Notification {} non envoyée pour {} : {}", template, booking.reference(), ex.getMessage());
            }
        });
    }

    @PreDestroy
    void close() {
        executor.close();
    }
}
