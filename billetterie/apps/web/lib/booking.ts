import "server-only";
import { cookies } from "next/headers";

// Les appels passent par le serveur Next.js : le navigateur ne parle jamais directement à l'API.
const API_URL = process.env.API_URL ?? "http://localhost:8080";

/** Nombre maximum de billets par réservation, le même que celui du service (BOOKING_MAX_TICKETS). */
export const MAX_TICKETS = 10;

export type PerformanceInfo = {
  id: string;
  eventSlug: string;
  eventTitle: string;
  startsAt: string;
  venue: { name: string; address: string; city: string };
  capacity: number;
  prices: { name: string; amountCents: number }[];
};

/** {@code held} : places bloquées par des réservations en attente de paiement. */
export type Availability = { performanceId: string; capacity: number; remaining: number; held: number };

/** Places bloquées le temps de payer (15 minutes) ; seul le paiement confirme une réservation. */
export const HOLD_MINUTES = 15;

export type Booking = {
  reference: string;
  /** PENDING : places bloquées jusqu'à expiresAt. CONFIRMED : payée. EXPIRED : pas payée à temps. */
  status: "PENDING" | "CONFIRMED" | "CANCELLED" | "EXPIRED";
  performance: { id: string; eventSlug: string; eventTitle: string; startsAt: string; venue: string; city: string };
  customerName: string;
  customerPhone: string | null;
  tickets: { tier: string; quantity: number; unitPriceCents: number }[];
  totalCents: number;
  createdAt: string;
  expiresAt: string | null;
  confirmedAt: string | null;
  cancelledAt: string | null;
};

export type BookingRequest = {
  performanceId: string;
  tickets: { tier: string; quantity: number }[];
  customer: { name: string; email: string; phone?: string };
};

export type Result<T> = { ok: true; value: T } | { ok: false; status: number; message: string };

const UNAVAILABLE = "Le service de réservation ne répond pas. Réessayez dans un instant.";
const PAYMENT_UNAVAILABLE = "Le paiement en ligne ne répond pas. Réessayez dans un instant.";
const PAYMENT_TIMEOUT = 30_000;

/**
 * @param timeoutMs attente maximale : plus longue pour le paiement, qui enchaîne plusieurs appels à Stripe
 *        (client, puis session de paiement) et dépasse vite quelques secondes.
 */
async function call<T>(path: string, init?: RequestInit, timeoutMs = 8000): Promise<Result<T>> {
  // Le message nomme le service qui n'a pas répondu, pour ne pas accuser la réservation d'un souci de paiement.
  const unavailable = path.startsWith("/payment") ? PAYMENT_UNAVAILABLE : UNAVAILABLE;
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api${path}`, {
      ...init,
      cache: "no-store",
      headers: init?.body ? { "Content-Type": "application/json" } : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { ok: false, status: 503, message: unavailable };
  }
  if (response.ok) return { ok: true, value: await response.json() };

  const problem = await response.json().catch(() => null);
  const message =
    response.status === 400 ? "Vérifiez les informations saisies."
    : response.status === 502 ? problem?.detail ?? "Stripe ne répond pas. Réessayez dans un instant."
    : response.status >= 500 ? problem?.detail ?? unavailable
    : problem?.detail ?? "La demande n'a pas abouti.";
  return { ok: false, status: response.status, message };
}

const ref = (reference: string) => encodeURIComponent(reference.trim().toUpperCase());
const mail = (email: string) => encodeURIComponent(email.trim());

export const getPerformance = (id: string) => call<PerformanceInfo>(`/catalog/performances/${encodeURIComponent(id)}`);
export const getAvailability = (id: string) => call<Availability>(`/booking/performances/${encodeURIComponent(id)}/availability`);
export const createBooking = (request: BookingRequest) =>
  call<Booking>("/booking/bookings", { method: "POST", body: JSON.stringify(request) });
export const findBooking = (reference: string, email: string) =>
  call<Booking>(`/booking/bookings/${ref(reference)}?email=${mail(email)}`);
export const cancelBooking = (reference: string, email: string) =>
  call<Booking>(`/booking/bookings/${ref(reference)}?email=${mail(email)}`, { method: "DELETE" });

// L'e-mail qui ouvre une réservation est gardé dans un cookie propre à cette réservation :
// il ne passe jamais dans l'adresse de la page.
const cookieName = (reference: string) => `resa-${reference.trim().toUpperCase()}`;

export async function rememberBooking(reference: string, email: string) {
  (await cookies()).set(cookieName(reference), email.trim(), {
    path: "/reservations",
    httpOnly: true,
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 90,
  });
}

export async function rememberedEmail(reference: string) {
  return (await cookies()).get(cookieName(reference))?.value;
}

export type Payment = {
  reference: string;
  status: "UNPAID" | "PENDING" | "PAID" | "REFUNDED";
  amountCents: number;
  paidAt: string | null;
  refundedAt: string | null;
  /** Faux si le service de paiement n'a pas de clé Stripe. */
  online: boolean;
};

const json = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });

export const getPayment = (reference: string, email: string) =>
  call<Payment>(`/payment/bookings/${ref(reference)}?email=${mail(email)}`, undefined, 15_000);
/** De quoi afficher le formulaire Stripe dans la page : rien de secret (clé publiable, secret de cette seule session). */
export type Checkout = { clientSecret: string; publishableKey: string };
export const startCheckout = (reference: string, email: string) =>
  call<Checkout>(`/payment/bookings/${ref(reference)}/checkout`, json({ email: email.trim() }), PAYMENT_TIMEOUT);
export const refundPayment = (reference: string, email: string) =>
  call<Payment>(`/payment/bookings/${ref(reference)}/refund`, json({ email: email.trim() }), PAYMENT_TIMEOUT);

export type Ticket = {
  reference: string;
  token: string;
  checkUrl: string;
  qrSvg: string;
  seats: number;
  paymentStatus: Payment["status"] | "UNKNOWN";
};

export type TicketCheck =
  | { valid: false; reason: string }
  | {
      valid: true;
      reference: string;
      customerName: string;
      eventTitle: string;
      eventSlug: string;
      startsAt: string;
      venue: string;
      city: string;
      seats: number;
      totalCents: number;
      paymentStatus: Payment["status"] | "UNKNOWN";
    };

export const getTicket = (reference: string, email: string) =>
  call<Ticket>(`/ticket/bookings/${ref(reference)}?email=${mail(email)}`);
export const checkTicket = (token: string) => call<TicketCheck>(`/ticket/check/${encodeURIComponent(token)}`);
