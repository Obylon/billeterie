package fr.billetterie.booking;

import java.net.http.HttpClient;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;

/** Lit les représentations dans le service catalogue, appelé directement dans le cluster (pas par la gateway). */
@Component
public class CatalogClient {

    public record PerformanceInfo(
            UUID id,
            String eventSlug,
            String eventTitle,
            OffsetDateTime startsAt,
            Venue venue,
            int capacity,
            List<PriceTier> prices) {
    }

    public record Venue(String name, String address, String city) {
    }

    public record PriceTier(String name, int amountCents) {
    }

    private final RestClient rest;

    public CatalogClient(@Value("${catalog.url}") String url) {
        HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(http);
        factory.setReadTimeout(Duration.ofSeconds(5));
        this.rest = RestClient.builder().baseUrl(url).requestFactory(factory).build();
    }

    /** La représentation, vide si le catalogue ne la connaît pas ; 503 si le catalogue ne répond pas. */
    public Optional<PerformanceInfo> performance(UUID id) {
        try {
            return Optional.ofNullable(rest.get()
                    .uri("/api/catalog/performances/{id}", id)
                    .retrieve()
                    .body(PerformanceInfo.class));
        }
        catch (HttpClientErrorException.NotFound ex) {
            return Optional.empty();
        }
        catch (RestClientException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Catalogue indisponible", ex);
        }
    }
}
