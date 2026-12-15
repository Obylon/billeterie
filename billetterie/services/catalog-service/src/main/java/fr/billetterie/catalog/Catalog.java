package fr.billetterie.catalog;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/** Réponses JSON de l'API. Les montants sont en centimes d'euro. */
public final class Catalog {

    private Catalog() {
    }

    public record EventSummary(
            UUID id,
            String slug,
            String title,
            String performer,
            Category category,
            boolean featured,
            OffsetDateTime nextDate,
            OffsetDateTime lastDate,
            int performanceCount,
            String venue,
            String city,
            Integer priceFromCents) {
    }

    public record EventPage(List<EventSummary> items, int page, int size, long total) {
    }

    public record EventDetail(
            UUID id,
            String slug,
            String title,
            String performer,
            Category category,
            String description,
            int durationMinutes,
            List<Performance> performances) {
    }

    public record Performance(
            UUID id,
            OffsetDateTime startsAt,
            Venue venue,
            List<PriceTier> prices) {
    }

    public record Venue(String name, String address, String city) {
    }

    /** Une représentation seule, avec la jauge de sa salle : ce que le service de réservation consulte. */
    public record PerformanceInfo(
            UUID id,
            String eventSlug,
            String eventTitle,
            OffsetDateTime startsAt,
            Venue venue,
            int capacity,
            List<PriceTier> prices) {
    }

    public record PriceTier(String name, int amountCents) {
    }

    public record CategoryCount(Category category, long events) {
    }
}
