package fr.billetterie.catalog;

import static org.hamcrest.Matchers.everyItem;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.is;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.UUID;

import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** Parcourt l'API sur un vrai PostgreSQL, avec les migrations et le jeu de démo. Nécessite Docker. */
@SpringBootTest
@AutoConfigureMockMvc
@Testcontainers
class CatalogApiTest {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17-alpine");

    @Autowired
    MockMvc mvc;

    @Test
    void exposesPrometheusMetricsForMonitoring() throws Exception {
        mvc.perform(get("/api/catalog/events")).andExpect(status().isOk());
        mvc.perform(get("/actuator/prometheus"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("http_server_requests_seconds_bucket")))
                .andExpect(content().string(containsString("application=\"catalog-service\"")))
                .andExpect(content().string(containsString("jvm_memory_used_bytes")));
    }

    @Test
    void paginatesUpcomingEvents() throws Exception {
        mvc.perform(get("/api/catalog/events").param("page", "1").param("size", "10"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total", is(16)))
                .andExpect(jsonPath("$.items", hasSize(6)));
    }

    @Test
    void combinesFilters() throws Exception {
        mvc.perform(get("/api/catalog/events").param("category", "THEATRE").param("city", "Paris"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items", hasSize(2)))
                .andExpect(jsonPath("$.items[*].city", everyItem(is("Paris"))));
    }

    @Test
    void searchIgnoresAccentsAndCase() throws Exception {
        mvc.perform(get("/api/catalog/events").param("q", "MAREES"))
                .andExpect(jsonPath("$.items[0].slug", is("marees-hautes")))
                .andExpect(jsonPath("$.items[0].priceFromCents", is(3200)));
    }

    @Test
    void returnsPerformancesAndPrices() throws Exception {
        mvc.perform(get("/api/catalog/events/grand-jour"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.performances", hasSize(3)))
                .andExpect(jsonPath("$.performances[0].prices", hasSize(2)));
    }

    @Test
    void returnsOnePerformanceWithCapacity() throws Exception {
        String body = mvc.perform(get("/api/catalog/events/tout-va-tres-bien"))
                .andReturn().getResponse().getContentAsString();
        String id = JsonPath.read(body, "$.performances[0].id");

        mvc.perform(get("/api/catalog/performances/{id}", id))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.eventSlug", is("tout-va-tres-bien")))
                .andExpect(jsonPath("$.capacity", is(90)))
                .andExpect(jsonPath("$.prices", hasSize(2)));
        mvc.perform(get("/api/catalog/performances/{id}", UUID.randomUUID()))
                .andExpect(status().isNotFound());
    }

    @Test
    void listsCategoriesAndCities() throws Exception {
        mvc.perform(get("/api/catalog/categories")).andExpect(jsonPath("$", hasSize(6)));
        mvc.perform(get("/api/catalog/cities")).andExpect(jsonPath("$", hasItem("Nantes")));
    }

    @Test
    void rejectsInvalidRequests() throws Exception {
        mvc.perform(get("/api/catalog/events").param("size", "1000")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/catalog/events").param("category", "CIRQUE")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/catalog/events/inconnu")).andExpect(status().isNotFound());
    }
}
