package fr.billetterie.booking;

import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import fr.billetterie.booking.Booking.BookingView;

/**
 * Routes pour les autres services du cluster uniquement : la gateway ne route que /api/booking/**,
 * et la NetworkPolicy du service limite qui peut le joindre.
 */
@RestController
@RequestMapping("/internal")
public class InternalController {

    private final BookingService bookings;

    public InternalController(BookingService bookings) {
        this.bookings = bookings;
    }

    @GetMapping("/bookings/{reference}")
    public ResponseEntity<BookingView> booking(@PathVariable String reference) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(bookings.findForCheck(reference.toUpperCase()));
    }

    /** Le paiement est validé chez Stripe : la réservation est confirmée et le billet émis. */
    @PostMapping("/bookings/{reference}/confirm")
    public BookingView confirm(@PathVariable String reference) {
        return bookings.confirm(reference.toUpperCase());
    }
}
