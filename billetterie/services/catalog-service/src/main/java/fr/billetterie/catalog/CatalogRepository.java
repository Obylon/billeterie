package fr.billetterie.catalog;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import fr.billetterie.catalog.Catalog.CategoryCount;
import fr.billetterie.catalog.Catalog.EventDetail;
import fr.billetterie.catalog.Catalog.EventSummary;
import fr.billetterie.catalog.Catalog.Performance;
import fr.billetterie.catalog.Catalog.PerformanceInfo;
import fr.billetterie.catalog.Catalog.PriceTier;
import fr.billetterie.catalog.Catalog.Venue;

@Repository
class CatalogRepository {

    /** Critères de recherche ; un champ null ne filtre pas, sauf {@code from} qui est obligatoire. */
    record Search(String text, Category category, String city, Boolean featured,
            OffsetDateTime from, OffsetDateTime to) {
    }

    /** Une ligne par spectacle : sa prochaine représentation parmi celles qui passent les filtres. */
    private static final String MATCHING = """
            WITH upcoming AS (
                SELECT p.event_id, p.id AS performance_id, p.starts_at, v.name AS venue, v.city,
                       row_number() OVER (PARTITION BY p.event_id ORDER BY p.starts_at, p.id) AS rank,
                       count(*) OVER (PARTITION BY p.event_id) AS performance_count,
                       max(p.starts_at) OVER (PARTITION BY p.event_id) AS last_date
                FROM performance p
                JOIN venue v ON v.id = p.venue_id
                WHERE p.starts_at >= :from
                  AND (CAST(:to AS timestamptz) IS NULL OR p.starts_at < :to)
                  AND (CAST(:city AS text) IS NULL OR v.city = :city)
            ), matching AS (
                SELECT e.*, u.starts_at, u.last_date, u.performance_count, u.venue, u.city
                FROM event e
                JOIN upcoming u ON u.event_id = e.id AND u.rank = 1
                WHERE (CAST(:category AS text) IS NULL OR e.category = :category)
                  AND (CAST(:featured AS boolean) IS NULL OR e.featured = :featured)
                  AND (CAST(:text AS text) IS NULL
                       OR strpos(lower(unaccent(e.title || ' ' || e.performer)), lower(unaccent(:text))) > 0)
            )
            """;

    private static final String SELECT_PAGE = MATCHING + """
            SELECT m.*, (
                SELECT min(t.amount_cents)
                FROM price_tier t
                JOIN performance p ON p.id = t.performance_id
                WHERE p.event_id = m.id AND p.starts_at >= :from
            ) AS price_from_cents
            FROM matching m
            ORDER BY m.starts_at, m.id
            LIMIT :limit OFFSET :offset
            """;

    private static final String COUNT = MATCHING + "SELECT count(*) FROM matching";

    private static final String SELECT_EVENT = """
            SELECT id, slug, title, performer, category, description, duration_minutes
            FROM event
            WHERE slug = :slug
            """;

    private static final String SELECT_PERFORMANCES = """
            SELECT p.id, p.starts_at, v.name, v.address, v.city
            FROM performance p
            JOIN venue v ON v.id = p.venue_id
            WHERE p.event_id = :eventId AND p.starts_at >= :from
            ORDER BY p.starts_at, p.id
            """;

    private static final String SELECT_PRICES = """
            SELECT t.performance_id, t.name, t.amount_cents
            FROM price_tier t
            JOIN performance p ON p.id = t.performance_id
            WHERE p.event_id = :eventId AND p.starts_at >= :from
            ORDER BY t.amount_cents DESC, t.name
            """;

    private static final String SELECT_PERFORMANCE = """
            SELECT p.id, p.starts_at, e.slug, e.title, v.name, v.address, v.city, v.capacity
            FROM performance p
            JOIN event e ON e.id = p.event_id
            JOIN venue v ON v.id = p.venue_id
            WHERE p.id = :id
            """;

    private static final String SELECT_PERFORMANCE_PRICES = """
            SELECT name, amount_cents
            FROM price_tier
            WHERE performance_id = :id
            ORDER BY amount_cents DESC, name
            """;

    private static final String SELECT_CATEGORIES = """
            SELECT e.category, count(DISTINCT e.id) AS events
            FROM event e
            JOIN performance p ON p.event_id = e.id
            WHERE p.starts_at >= :from
            GROUP BY e.category
            ORDER BY e.category
            """;

    private static final String SELECT_CITIES = """
            SELECT DISTINCT v.city
            FROM venue v
            JOIN performance p ON p.venue_id = v.id
            WHERE p.starts_at >= :from
            ORDER BY v.city
            """;

    private final JdbcClient jdbc;

    CatalogRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    List<EventSummary> search(Search search, int limit, long offset) {
        return bind(jdbc.sql(SELECT_PAGE), search)
                .param("limit", limit)
                .param("offset", offset)
                .query(CatalogRepository::toSummary)
                .list();
    }

    long count(Search search) {
        return bind(jdbc.sql(COUNT), search).query(Long.class).single();
    }

    Optional<EventDetail> findBySlug(String slug, OffsetDateTime from) {
        return jdbc.sql(SELECT_EVENT)
                .param("slug", slug)
                .query((rs, row) -> {
                    UUID id = rs.getObject("id", UUID.class);
                    return new EventDetail(id, rs.getString("slug"), rs.getString("title"),
                            rs.getString("performer"), Category.valueOf(rs.getString("category")),
                            rs.getString("description"), rs.getInt("duration_minutes"),
                            performances(id, from));
                })
                .optional();
    }

    Optional<PerformanceInfo> findPerformance(UUID id) {
        List<PriceTier> prices = jdbc.sql(SELECT_PERFORMANCE_PRICES)
                .param("id", id)
                .query((rs, row) -> new PriceTier(rs.getString("name"), rs.getInt("amount_cents")))
                .list();
        return jdbc.sql(SELECT_PERFORMANCE)
                .param("id", id)
                .query((rs, row) -> new PerformanceInfo(
                        rs.getObject("id", UUID.class),
                        rs.getString("slug"),
                        rs.getString("title"),
                        rs.getObject("starts_at", OffsetDateTime.class),
                        new Venue(rs.getString("name"), rs.getString("address"), rs.getString("city")),
                        rs.getInt("capacity"),
                        prices))
                .optional();
    }

    List<CategoryCount> categories(OffsetDateTime from) {
        return jdbc.sql(SELECT_CATEGORIES)
                .param("from", from)
                .query((rs, row) -> new CategoryCount(
                        Category.valueOf(rs.getString("category")), rs.getLong("events")))
                .list();
    }

    List<String> cities(OffsetDateTime from) {
        return jdbc.sql(SELECT_CITIES).param("from", from).query(String.class).list();
    }

    private List<Performance> performances(UUID eventId, OffsetDateTime from) {
        record Price(UUID performanceId, PriceTier tier) {
        }
        Map<UUID, List<PriceTier>> prices = jdbc.sql(SELECT_PRICES)
                .param("eventId", eventId)
                .param("from", from)
                .query((rs, row) -> new Price(rs.getObject("performance_id", UUID.class),
                        new PriceTier(rs.getString("name"), rs.getInt("amount_cents"))))
                .list()
                .stream()
                .collect(Collectors.groupingBy(Price::performanceId,
                        Collectors.mapping(Price::tier, Collectors.toList())));

        return jdbc.sql(SELECT_PERFORMANCES)
                .param("eventId", eventId)
                .param("from", from)
                .query((rs, row) -> {
                    UUID id = rs.getObject("id", UUID.class);
                    return new Performance(id, rs.getObject("starts_at", OffsetDateTime.class),
                            new Venue(rs.getString("name"), rs.getString("address"), rs.getString("city")),
                            prices.getOrDefault(id, List.of()));
                })
                .list();
    }

    private static JdbcClient.StatementSpec bind(JdbcClient.StatementSpec statement, Search search) {
        return statement
                .param("text", search.text(), Types.VARCHAR)
                .param("category", search.category() == null ? null : search.category().name(), Types.VARCHAR)
                .param("city", search.city(), Types.VARCHAR)
                .param("featured", search.featured(), Types.BOOLEAN)
                .param("from", search.from(), Types.TIMESTAMP_WITH_TIMEZONE)
                .param("to", search.to(), Types.TIMESTAMP_WITH_TIMEZONE);
    }

    private static EventSummary toSummary(ResultSet rs, int row) throws SQLException {
        return new EventSummary(
                rs.getObject("id", UUID.class),
                rs.getString("slug"),
                rs.getString("title"),
                rs.getString("performer"),
                Category.valueOf(rs.getString("category")),
                rs.getBoolean("featured"),
                rs.getObject("starts_at", OffsetDateTime.class),
                rs.getObject("last_date", OffsetDateTime.class),
                rs.getInt("performance_count"),
                rs.getString("venue"),
                rs.getString("city"),
                rs.getObject("price_from_cents", Integer.class));
    }
}
