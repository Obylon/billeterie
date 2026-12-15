package fr.billetterie.booking;

import java.net.URI;
import java.util.UUID;

import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import fr.billetterie.booking.Booking.Availability;
import fr.billetterie.booking.Booking.BookingRequest;
import fr.billetterie.booking.Booking.BookingView;
import jakarta.validation.Valid;

@RestController
@RequestMapping("/api/booking")
public class BookingController {

    private final BookingService bookings;

    public BookingController(BookingService bookings) {
        this.bookings = bookings;
    }

    @PostMapping("/bookings")
    public ResponseEntity<BookingView> book(@Valid @RequestBody BookingRequest request) {
        BookingView booking = bookings.book(request);
        return ResponseEntity.created(URI.create("/api/booking/bookings/" + booking.reference())).body(booking);
    }

    @GetMapping("/bookings/{reference}")
    public ResponseEntity<BookingView> booking(@PathVariable String reference, @RequestParam String email) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(bookings.find(reference, email));
    }

    @DeleteMapping("/bookings/{reference}")
    public BookingView cancel(@PathVariable String reference, @RequestParam String email) {
        return bookings.cancel(reference, email);
    }

    /** Places restantes pour une représentation. */
    @GetMapping("/performances/{id}/availability")
    public ResponseEntity<Availability> availability(@PathVariable UUID id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(bookings.availability(id));
    }
}
