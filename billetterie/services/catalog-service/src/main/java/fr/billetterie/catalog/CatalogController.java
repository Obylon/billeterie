package fr.billetterie.catalog;

import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import fr.billetterie.catalog.Catalog.CategoryCount;
import fr.billetterie.catalog.Catalog.EventDetail;
import fr.billetterie.catalog.Catalog.EventPage;
import fr.billetterie.catalog.Catalog.PerformanceInfo;
import fr.billetterie.catalog.CatalogRepository.Search;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Size;

@RestController
@RequestMapping("/api/catalog")
@Transactional(readOnly = true)
public class CatalogController {

    private final CatalogRepository repository;

    public CatalogController(CatalogRepository repository) {
        this.repository = repository;
    }

    /** Spectacles ayant au moins une représentation à venir, du plus proche au plus lointain. */
    @GetMapping("/events")
    public ResponseEntity<EventPage> events(
            @RequestParam(required = false) @Size(max = 100) String q,
            @RequestParam(required = false) Category category,
            @RequestParam(required = false) @Size(max = 100) String city,
            @RequestParam(required = false) Boolean featured,
            @RequestParam(required = false) OffsetDateTime from,
            @RequestParam(required = false) OffsetDateTime to,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "12") @Min(1) @Max(100) int size) {

        OffsetDateTime now = OffsetDateTime.now();
        Search search = new Search(blankToNull(q), category, blankToNull(city), featured,
                from == null || from.isBefore(now) ? now : from, to);
        return cached(new EventPage(
                repository.search(search, size, (long) page * size), page, size, repository.count(search)));
    }

    @GetMapping("/events/{slug}")
    public ResponseEntity<EventDetail> event(@PathVariable String slug) {
        return cached(repository.findBySlug(slug, OffsetDateTime.now())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Spectacle introuvable")));
    }

    /** Une représentation, passée ou à venir : le service de réservation y lit tarifs et jauge. */
    @GetMapping("/performances/{id}")
    public ResponseEntity<PerformanceInfo> performance(@PathVariable UUID id) {
        return cached(repository.findPerformance(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Représentation introuvable")));
    }

    @GetMapping("/categories")
    public ResponseEntity<List<CategoryCount>> categories() {
        return cached(repository.categories(OffsetDateTime.now()));
    }

    @GetMapping("/cities")
    public ResponseEntity<List<String>> cities() {
        return cached(repository.cities(OffsetDateTime.now()));
    }

    private static <T> ResponseEntity<T> cached(T body) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.maxAge(Duration.ofSeconds(30)).cachePublic())
                .body(body);
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.strip();
    }
}
