// Fonction Knative : billet avec QR code d'une réservation, et contrôle d'un billet scanné à l'entrée.
// Sans état : elle peut s'éteindre quand personne ne l'appelle (scale to zero) et redémarre en quelques ms.
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

type App struct {
	signer   Signer
	backends Backends
	siteURL  string
	now      func() time.Time
}

func problem(w http.ResponseWriter, status int, detail string) {
	w.Header().Set("Content-Type", "application/problem+json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]any{"title": http.StatusText(status), "status": status, "detail": detail})
}

func reply(w http.ResponseWriter, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(body)
}

// Ticket : le billet d'une réservation confirmée, pour son titulaire (référence + e-mail).
func (a App) Ticket(w http.ResponseWriter, r *http.Request) {
	reference := strings.ToUpper(r.PathValue("reference"))
	email := strings.TrimSpace(r.URL.Query().Get("email"))
	if email == "" {
		problem(w, http.StatusBadRequest, "Paramètre email obligatoire")
		return
	}
	booking, err := a.backends.Booking(r.Context(), reference, email)
	switch {
	case errors.Is(err, errUnavailable):
		problem(w, http.StatusServiceUnavailable, "Service de réservation indisponible")
		return
	case err != nil:
		problem(w, http.StatusBadGateway, "Réponse illisible du service de réservation")
		return
	case booking == nil:
		problem(w, http.StatusNotFound, "Réservation introuvable")
		return
	case booking.Status != "CONFIRMED":
		problem(w, http.StatusConflict, notIssued[booking.Status])
		return
	}

	token := a.signer.Token(booking.Reference)
	checkURL := a.siteURL + "/controle/" + token
	svg, err := QRSVG(checkURL)
	if err != nil {
		problem(w, http.StatusInternalServerError, "QR code impossible à générer")
		return
	}
	reply(w, map[string]any{
		"reference":     booking.Reference,
		"token":         token,
		"checkUrl":      checkURL,
		"qrSvg":         svg,
		"seats":         booking.Seats(),
		"paymentStatus": a.backends.PaymentStatus(r.Context(), booking.Reference),
	})
}

// Pourquoi une réservation n'a pas (ou plus) de billet : seul le paiement confirme une réservation.
var notIssued = map[string]string{
	"PENDING":   "Paiement en attente : le billet est émis après le paiement",
	"EXPIRED":   "Délai de paiement dépassé : places remises en vente",
	"CANCELLED": "Réservation annulée",
}

// Check : ce que voit le contrôleur en scannant un billet. Toujours 200 : la réponse dit si le billet est valide.
func (a App) Check(w http.ResponseWriter, r *http.Request) {
	invalid := func(reason string) { reply(w, map[string]any{"valid": false, "reason": reason}) }

	reference, ok := a.signer.Verify(r.PathValue("token"))
	if !ok {
		invalid("QR code non reconnu : ce billet n'a pas été émis par la billetterie")
		return
	}
	booking, err := a.backends.Booking(r.Context(), reference, "")
	switch {
	case err != nil:
		problem(w, http.StatusServiceUnavailable, "Service de réservation indisponible")
		return
	case booking == nil:
		invalid("Réservation introuvable")
		return
	case booking.Status != "CONFIRMED":
		invalid(notIssued[booking.Status])
		return
	case a.now().After(booking.Performance.StartsAt.Add(4 * time.Hour)):
		invalid("Représentation terminée")
		return
	}
	payment := a.backends.PaymentStatus(r.Context(), reference)
	reply(w, map[string]any{
		"valid":         true,
		"reference":     booking.Reference,
		"customerName":  booking.CustomerName,
		"eventTitle":    booking.Performance.EventTitle,
		"eventSlug":     booking.Performance.EventSlug,
		"startsAt":      booking.Performance.StartsAt,
		"venue":         booking.Performance.Venue,
		"city":          booking.Performance.City,
		"seats":         booking.Seats(),
		"totalCents":    booking.TotalCents,
		"paymentStatus": payment,
	})
}

func (a App) Routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/ticket/bookings/{reference}", a.Ticket)
	mux.HandleFunc("GET /api/ticket/check/{token}", a.Check)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) })
	return mux
}

func env(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))

	secret := os.Getenv("TICKET_SECRET")
	if secret == "" {
		// Sans secret partagé, un billet n'est valide que tant que cette instance tourne.
		random := make([]byte, 32)
		rand.Read(random)
		secret = hex.EncodeToString(random)
		log.Warn("TICKET_SECRET absent : secret temporaire, les QR codes changeront au redémarrage")
	}

	app := App{
		signer: Signer{secret: []byte(secret)},
		backends: Backends{
			BookingURL: strings.TrimRight(env("BOOKING_URL", "http://localhost:8082"), "/"),
			PaymentURL: strings.TrimRight(env("PAYMENT_URL", "http://localhost:8083"), "/"),
			HTTP:       &http.Client{Timeout: 5 * time.Second},
		},
		siteURL: strings.TrimRight(env("SITE_URL", "http://localhost:3000"), "/"),
		now:     time.Now,
	}

	// Knative donne le port dans PORT (8080 par défaut).
	address := ":" + env("PORT", "8080")
	log.Info("billets prêts", "adresse", address)
	server := &http.Server{Addr: address, Handler: app.Routes(), ReadHeaderTimeout: 5 * time.Second}

	// Knative envoie SIGTERM avant d'éteindre l'instance : finir les requêtes en cours.
	stop, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer cancel()
	go func() {
		<-stop.Done()
		shutdown, done := context.WithTimeout(context.Background(), 10*time.Second)
		defer done()
		server.Shutdown(shutdown)
	}()
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Error("arrêt", "erreur", err)
		os.Exit(1)
	}
}
