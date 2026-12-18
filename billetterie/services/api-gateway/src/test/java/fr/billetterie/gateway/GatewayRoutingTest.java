package fr.billetterie.gateway;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.webtestclient.autoconfigure.AutoConfigureWebTestClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.reactive.server.WebTestClient;

@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@AutoConfigureWebTestClient
class GatewayRoutingTest {

    private static final HttpServer CATALOG = echo("catalog");
    private static final HttpServer BOOKING = echo("booking");
    private static final HttpServer PAYMENT = echo("payment");
    private static final HttpServer TICKET = echo("ticket");

    @Autowired
    WebTestClient client;

    @DynamicPropertySource
    static void catalogUrl(DynamicPropertyRegistry registry) {
        registry.add("CATALOG_URL", () -> "http://localhost:" + CATALOG.getAddress().getPort());
        registry.add("BOOKING_URL", () -> "http://localhost:" + BOOKING.getAddress().getPort());
        registry.add("PAYMENT_URL", () -> "http://localhost:" + PAYMENT.getAddress().getPort());
        registry.add("TICKET_URL", () -> "http://localhost:" + TICKET.getAddress().getPort());
    }

    @AfterAll
    static void stopServices() {
        CATALOG.stop(0);
        BOOKING.stop(0);
        PAYMENT.stop(0);
        TICKET.stop(0);
    }

    @Test
    void forwardsPathAndQueryToCatalog() {
        client.get().uri("/api/catalog/events?city=Lyon").exchange()
                .expectStatus().isOk()
                .expectBody(String.class).isEqualTo("catalog GET /api/catalog/events?city=Lyon");
    }

    @Test
    void forwardsBookingsIncludingWrites() {
        client.post().uri("/api/booking/bookings").bodyValue("{}").exchange()
                .expectStatus().isOk()
                .expectBody(String.class).isEqualTo("booking POST /api/booking/bookings");
        client.delete().uri("/api/booking/bookings/ABCD2345?email=a@b.fr").exchange()
                .expectBody(String.class).isEqualTo("booking DELETE /api/booking/bookings/ABCD2345?email=a@b.fr");
        client.post().uri("/api/payment/bookings/ABCD2345/checkout").bodyValue("{}").exchange()
                .expectBody(String.class).isEqualTo("payment POST /api/payment/bookings/ABCD2345/checkout");
        client.delete().uri("/api/payment/bookings/ABCD2345").exchange()
                .expectStatus().isNotFound();
        client.get().uri("/api/ticket/check/ABCD2345.sig").exchange()
                .expectBody(String.class).isEqualTo("ticket GET /api/ticket/check/ABCD2345.sig");
    }

    @Test
    void exposesPrometheusMetricsPerRoute() {
        client.get().uri("/api/catalog/events").exchange().expectStatus().isOk();
        client.get().uri("/actuator/prometheus").exchange()
                .expectStatus().isOk()
                .expectBody(String.class).value(body -> {
                    if (!body.contains("application=\"api-gateway\"") || !body.contains("http_server_requests_seconds_bucket")) {
                        throw new AssertionError("métriques Prometheus incomplètes");
                    }
                });
    }

    @Test
    void doesNotExposeOtherPathsOrWrites() {
        client.get().uri("/swagger-ui.html").exchange().expectStatus().isNotFound();
        client.post().uri("/api/catalog/events").exchange().expectStatus().isNotFound();
    }

    /** Répond avec son nom, la méthode et l'URI reçues. */
    private static HttpServer echo(String name) {
        try {
            HttpServer server = HttpServer.create(new InetSocketAddress("localhost", 0), 0);
            server.createContext("/", exchange -> {
                byte[] body = (name + " " + exchange.getRequestMethod() + " " + exchange.getRequestURI())
                        .getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200, body.length);
                exchange.getResponseBody().write(body);
                exchange.close();
            });
            server.start();
            return server;
        }
        catch (IOException ex) {
            throw new IllegalStateException(ex);
        }
    }
}
