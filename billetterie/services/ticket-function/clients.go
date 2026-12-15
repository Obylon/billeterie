package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"time"
)

var errUnavailable = errors.New("service injoignable")

// Booking : ce que le service de réservation renvoie, réduit à ce qu'imprime un billet.
type Booking struct {
	Reference    string `json:"reference"`
	Status       string `json:"status"`
	CustomerName string `json:"customerName"`
	TotalCents   int    `json:"totalCents"`
	Performance  struct {
		EventTitle string    `json:"eventTitle"`
		EventSlug  string    `json:"eventSlug"`
		StartsAt   time.Time `json:"startsAt"`
		Venue      string    `json:"venue"`
		City       string    `json:"city"`
	} `json:"performance"`
	Tickets []struct {
		Tier     string `json:"tier"`
		Quantity int    `json:"quantity"`
	} `json:"tickets"`
}

func (b Booking) Seats() int {
	seats := 0
	for _, t := range b.Tickets {
		seats += t.Quantity
	}
	return seats
}

// Backends : les services interrogés, appelés directement dans le cluster.
type Backends struct {
	BookingURL string
	PaymentURL string
	HTTP       *http.Client
}

// getJSON renvoie false si la ressource n'existe pas (404), une erreur si le service ne répond pas.
func (b Backends) getJSON(ctx context.Context, address string, target any) (bool, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return false, err
	}
	response, err := b.HTTP.Do(request)
	if err != nil {
		return false, fmt.Errorf("%w : %v", errUnavailable, err)
	}
	defer response.Body.Close()
	switch {
	case response.StatusCode == http.StatusNotFound:
		return false, nil
	case response.StatusCode != http.StatusOK:
		return false, fmt.Errorf("%w : statut %d", errUnavailable, response.StatusCode)
	}
	return true, json.NewDecoder(response.Body).Decode(target)
}

// Booking lit une réservation avec l'e-mail du client (API publique) ou, sans e-mail, par l'API interne
// que seuls les services du cluster joignent : c'est ce que fait le contrôle à l'entrée.
func (b Backends) Booking(ctx context.Context, reference, email string) (*Booking, error) {
	address := b.BookingURL + "/internal/bookings/" + url.PathEscape(reference)
	if email != "" {
		address = b.BookingURL + "/api/booking/bookings/" + url.PathEscape(reference) + "?email=" + url.QueryEscape(email)
	}
	var booking Booking
	found, err := b.getJSON(ctx, address, &booking)
	if err != nil || !found {
		return nil, err
	}
	return &booking, nil
}

// PaymentStatus : UNPAID, PENDING, PAID, REFUNDED, ou UNKNOWN si le service de paiement ne répond pas.
func (b Backends) PaymentStatus(ctx context.Context, reference string) string {
	var payment struct {
		Status string `json:"status"`
	}
	found, err := b.getJSON(ctx, b.PaymentURL+"/internal/bookings/"+url.PathEscape(reference), &payment)
	if err != nil || !found || payment.Status == "" {
		return "UNKNOWN"
	}
	return payment.Status
}
