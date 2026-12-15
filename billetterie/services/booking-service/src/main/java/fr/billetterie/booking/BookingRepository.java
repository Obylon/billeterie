package fr.billetterie.booking;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import fr.billetterie.booking.Booking.BookingView;
import fr.billetterie.booking.Booking.PerformanceSummary;
import fr.billetterie.booking.Booking.Status;
import fr.billetterie.booking.Booking.Ticket;

@Repository
class BookingRepository {

    /** Une réservation lue en base, avec ce qu'il faut pour l'annuler. */
    record Stored(UUID id, String email, BookingView view) {
    }

    private static final String SELECT_BOOKING = """
            SELECT id, reference, status, performance_id, event_slug, event_title, starts_at, venue, city,
                   customer_name, customer_email, customer_phone, total_cents, created_at, expires_at, confirmed_at, cancelled_at
            FROM booking
            WHERE reference = :reference
            """;

    private final JdbcClient jdbc;

    BookingRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Met à jour la jauge connue pour la représentation, sans toucher aux places déjà vendues. */
    void syncCapacity(UUID performanceId, int capacity) {
        jdbc.sql("""
                INSERT INTO performance_stock (performance_id, capacity) VALUES (:id, :capacity)
                ON CONFLICT (performance_id) DO UPDATE SET capacity = EXCLUDED.capacity
                """)
                .param("id", performanceId)
                .param("capacity", capacity)
                .update();
    }

    /** Prend des places en une seule requête : deux réservations simultanées ne peuvent pas dépasser la jauge. */
    boolean reserve(UUID performanceId, int quantity) {
        return jdbc.sql("""
                UPDATE performance_stock SET booked = booked + :quantity
                WHERE performance_id = :id AND booked + :quantity <= capacity
                """)
                .param("id", performanceId)
                .param("quantity", quantity)
                .update() == 1;
    }

    void release(UUID performanceId, int quantity) {
        jdbc.sql("UPDATE performance_stock SET booked = greatest(booked - :quantity, 0) WHERE performance_id = :id")
                .param("id", performanceId)
                .param("quantity", quantity)
                .update();
    }

    int booked(UUID performanceId) {
        return jdbc.sql("SELECT booked FROM performance_stock WHERE performance_id = :id")
                .param("id", performanceId)
                .query(Integer.class)
                .optional()
                .orElse(0);
    }

    UUID insert(String reference, PerformanceSummary performance, String name, String email, String phone, int totalCents,
            OffsetDateTime expiresAt, List<Ticket> tickets) {
        UUID id = jdbc.sql("""
                INSERT INTO booking (reference, performance_id, event_slug, event_title, starts_at, venue, city,
                                     customer_name, customer_email, customer_phone, status, total_cents, expires_at)
                VALUES (:reference, :performanceId, :slug, :title, :startsAt, :venue, :city,
                        :name, :email, :phone, 'PENDING', :total, :expiresAt)
                RETURNING id
                """)
                .param("reference", reference)
                .param("performanceId", performance.id())
                .param("slug", performance.eventSlug())
                .param("title", performance.eventTitle())
                .param("startsAt", performance.startsAt())
                .param("venue", performance.venue())
                .param("city", performance.city())
                .param("name", name)
                .param("email", email)
                .param("phone", phone)
                .param("total", totalCents)
                .param("expiresAt", expiresAt)
                .query(UUID.class)
                .single();
        for (Ticket ticket : tickets) {
            jdbc.sql("""
                    INSERT INTO booking_line (booking_id, tier, quantity, unit_price_cents)
                    VALUES (:id, :tier, :quantity, :price)
                    """)
                    .param("id", id)
                    .param("tier", ticket.tier())
                    .param("quantity", ticket.quantity())
                    .param("price", ticket.unitPriceCents())
                    .update();
        }
        return id;
    }

    /** Verrouille la ligne : deux annulations simultanées ne rendent les places qu'une fois. */
    Optional<Stored> findForUpdate(String reference) {
        return find(SELECT_BOOKING + " FOR UPDATE", reference);
    }

    Optional<Stored> find(String reference) {
        return find(SELECT_BOOKING, reference);
    }

    void confirm(UUID id, OffsetDateTime at) {
        jdbc.sql("UPDATE booking SET status = 'CONFIRMED', confirmed_at = :at WHERE id = :id")
                .param("id", id)
                .param("at", at)
                .update();
    }

    /** Places bloquées par les réservations en attente de paiement. */
    int held(UUID performanceId) {
        return jdbc.sql("""
                SELECT coalesce(sum(l.quantity), 0) FROM booking b JOIN booking_line l ON l.booking_id = b.id
                WHERE b.performance_id = :id AND b.status = 'PENDING'
                """)
                .param("id", performanceId)
                .query(Integer.class)
                .single();
    }

    /**
     * Passe en EXPIRED les réservations en attente dont le délai est dépassé et rend leurs places.
     * SKIP LOCKED : plusieurs instances balaient sans se gêner, et une réservation en cours de
     * confirmation (verrouillée) n'est pas touchée.
     */
    List<UUID> expire(OffsetDateTime before, int limit) {
        List<UUID> ids = jdbc.sql("""
                SELECT id FROM booking WHERE status = 'PENDING' AND expires_at < :before
                ORDER BY expires_at LIMIT :limit FOR UPDATE SKIP LOCKED
                """)
                .param("before", before)
                .param("limit", limit)
                .query(UUID.class)
                .list();
        for (UUID id : ids) {
            jdbc.sql("""
                    WITH expired AS (
                        UPDATE booking SET status = 'EXPIRED' WHERE id = :id RETURNING performance_id
                    )
                    UPDATE performance_stock s
                    SET booked = greatest(s.booked - (SELECT sum(quantity) FROM booking_line WHERE booking_id = :id), 0)
                    FROM expired WHERE s.performance_id = expired.performance_id
                    """)
                    .param("id", id)
                    .update();
        }
        return ids;
    }

    void cancel(UUID id, OffsetDateTime at) {
        jdbc.sql("UPDATE booking SET status = 'CANCELLED', cancelled_at = :at WHERE id = :id")
                .param("id", id)
                .param("at", at)
                .update();
    }

    private Optional<Stored> find(String sql, String reference) {
        return jdbc.sql(sql)
                .param("reference", reference)
                .query((rs, row) -> {
                    UUID id = rs.getObject("id", UUID.class);
                    return new Stored(id, rs.getString("customer_email"), new BookingView(
                            rs.getString("reference"),
                            Status.valueOf(rs.getString("status")),
                            new PerformanceSummary(
                                    rs.getObject("performance_id", UUID.class),
                                    rs.getString("event_slug"),
                                    rs.getString("event_title"),
                                    rs.getObject("starts_at", OffsetDateTime.class),
                                    rs.getString("venue"),
                                    rs.getString("city")),
                            rs.getString("customer_name"),
                            rs.getString("customer_phone"),
                            tickets(id),
                            rs.getInt("total_cents"),
                            rs.getObject("created_at", OffsetDateTime.class),
                            rs.getObject("expires_at", OffsetDateTime.class),
                            rs.getObject("confirmed_at", OffsetDateTime.class),
                            rs.getObject("cancelled_at", OffsetDateTime.class)));
                })
                .optional();
    }

    private List<Ticket> tickets(UUID bookingId) {
        return jdbc.sql("""
                SELECT tier, quantity, unit_price_cents FROM booking_line
                WHERE booking_id = :id ORDER BY unit_price_cents DESC, tier
                """)
                .param("id", bookingId)
                .query((rs, row) -> new Ticket(rs.getString("tier"), rs.getInt("quantity"),
                        rs.getInt("unit_price_cents")))
                .list();
    }
}
