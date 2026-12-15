package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const bookingJSON = `{"reference":"%s","status":"%s","customerName":"Camille Martin","totalCents":7700,
 "performance":{"eventTitle":"Tout va très bien","eventSlug":"tout-va-tres-bien","startsAt":"2026-06-21T19:00:00Z","venue":"Le Petit Rideau","city":"Marseille"},
 "tickets":[{"tier":"Tarif plein","quantity":2},{"tier":"Tarif réduit","quantity":1}]}`

// Faux services de réservation et de paiement.
func backends(t *testing.T, statuses map[string]string, paid map[string]string) (string, string) {
	booking := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		parts := strings.Split(r.URL.Path, "/")
		reference := parts[len(parts)-1]
		status, ok := statuses[reference]
		public := strings.HasPrefix(r.URL.Path, "/api/booking/bookings/")
		if !ok || (public && r.URL.Query().Get("email") != "camille@example.com") {
			http.NotFound(w, r)
			return
		}
		fmt.Fprintf(w, bookingJSON, reference, status)
	}))
	payment := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reference := r.URL.Path[strings.LastIndex(r.URL.Path, "/")+1:]
		json.NewEncoder(w).Encode(map[string]string{"reference": reference, "status": paid[reference]})
	}))
	t.Cleanup(booking.Close)
	t.Cleanup(payment.Close)
	return booking.URL, payment.URL
}

func newApp(t *testing.T, now time.Time) (App, http.Handler) {
	bookingURL, paymentURL := backends(t,
		map[string]string{"ABCD2345": "CONFIRMED", "ANNUL234": "CANCELLED", "ATTENTE2": "PENDING", "EXPIRE23": "EXPIRED"},
		map[string]string{"ABCD2345": "PAID", "ANNUL234": "REFUNDED"})
	app := App{
		signer:   Signer{secret: []byte("secret-de-test")},
		backends: Backends{BookingURL: bookingURL, PaymentURL: paymentURL, HTTP: http.DefaultClient},
		siteURL:  "http://site.test",
		now:      func() time.Time { return now },
	}
	return app, app.Routes()
}

func get(t *testing.T, handler http.Handler, path string) (int, map[string]any) {
	t.Helper()
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, path, nil))
	var body map[string]any
	json.Unmarshal(recorder.Body.Bytes(), &body)
	return recorder.Code, body
}

var before = time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)

func TestTicketForConfirmedBooking(t *testing.T) {
	app, handler := newApp(t, before)
	code, body := get(t, handler, "/api/ticket/bookings/abcd2345?email=camille@example.com")
	if code != http.StatusOK {
		t.Fatalf("statut %d : %v", code, body)
	}
	token := app.signer.Token("ABCD2345")
	if body["token"] != token || body["checkUrl"] != "http://site.test/controle/"+token {
		t.Errorf("jeton ou adresse inattendus : %v", body)
	}
	if body["seats"] != 3.0 || body["paymentStatus"] != "PAID" {
		t.Errorf("places ou paiement inattendus : %v", body)
	}
	if svg, _ := body["qrSvg"].(string); !strings.HasPrefix(svg, "<svg") || !strings.Contains(svg, "<path") {
		t.Errorf("QR code SVG attendu, reçu %.60q", svg)
	}
}

func TestNoTicketWithoutTheRightEmailOrWhenCancelled(t *testing.T) {
	_, handler := newApp(t, before)
	for path, want := range map[string]int{
		"/api/ticket/bookings/ABCD2345":                           http.StatusBadRequest,
		"/api/ticket/bookings/ABCD2345?email=autre@example.com":   http.StatusNotFound,
		"/api/ticket/bookings/ANNUL234?email=camille@example.com": http.StatusConflict,
		"/api/ticket/bookings/INCONNU2?email=camille@example.com": http.StatusNotFound,
	} {
		if code, _ := get(t, handler, path); code != want {
			t.Errorf("%s : statut %d, attendu %d", path, code, want)
		}
	}
}

func TestCheckAtTheEntrance(t *testing.T) {
	app, handler := newApp(t, before)

	code, body := get(t, handler, "/api/ticket/check/"+app.signer.Token("ABCD2345"))
	if code != http.StatusOK || body["valid"] != true || body["customerName"] != "Camille Martin" || body["seats"] != 3.0 {
		t.Fatalf("billet valide attendu : %d %v", code, body)
	}

	cases := map[string]string{
		"ABCD2345.faussesignature":        "non reconnu",
		"ZZZZ2345." + app.signer.mac("X"): "non reconnu",
		"pas-un-jeton":                    "non reconnu",
		app.signer.Token("ANNUL234"):      "annulée",
		app.signer.Token("ATTENTE2"):      "Paiement en attente",
		app.signer.Token("EXPIRE23"):      "Délai de paiement dépassé",
		app.signer.Token("INCONNU2"):      "introuvable",
	}
	for token, reason := range cases {
		_, body := get(t, handler, "/api/ticket/check/"+token)
		if body["valid"] != false || !strings.Contains(body["reason"].(string), reason) {
			t.Errorf("%s : %v, attendu « %s »", token, body, reason)
		}
	}
}

func TestCheckAfterTheShow(t *testing.T) {
	app, handler := newApp(t, time.Date(2026, 6, 22, 12, 0, 0, 0, time.UTC))
	_, body := get(t, handler, "/api/ticket/check/"+app.signer.Token("ABCD2345"))
	if body["valid"] != false || body["reason"] != "Représentation terminée" {
		t.Errorf("billet expiré attendu : %v", body)
	}
}

func TestBookingServiceDown(t *testing.T) {
	app, _ := newApp(t, before)
	app.backends.BookingURL = "http://127.0.0.1:1"
	code, _ := get(t, app.Routes(), "/api/ticket/check/"+app.signer.Token("ABCD2345"))
	if code != http.StatusServiceUnavailable {
		t.Errorf("statut %d, attendu 503", code)
	}
}

func TestTokensDependOnTheSecret(t *testing.T) {
	a, b := Signer{secret: []byte("a")}, Signer{secret: []byte("b")}
	if _, ok := b.Verify(a.Token("ABCD2345")); ok {
		t.Error("un jeton signé avec un autre secret ne doit pas être accepté")
	}
	if reference, ok := a.Verify(a.Token("ABCD2345")); !ok || reference != "ABCD2345" {
		t.Error("le jeton doit redonner sa référence")
	}
}
