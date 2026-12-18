import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { buildApp } from "../src/app.js";
import { HttpError } from "../src/clients.js";
import { createPool, migrate } from "../src/db.js";
import { assertPublishableTestKey, assertTestKey } from "../src/stripe.js";

const NOW = new Date("2026-06-01T12:00:00Z");
let clock = NOW;
const minutes = (n) => new Date(NOW.getTime() + n * 60_000);
const EMAIL = "camille@example.com";

/** Faux service de réservation : réservations en mémoire, vérifiées par référence et e-mail. */
const bookings = new Map();
const fakeBookings = {
  down: false,
  async find(reference, email) {
    if (this.down) throw new HttpError(503, "Service de réservation indisponible");
    const booking = bookings.get(reference);
    return booking && booking.email === email.toLowerCase() ? booking : null;
  },
  async get(reference) {
    if (this.down) throw new HttpError(503, "Service de réservation indisponible");
    return bookings.get(reference) ?? null;
  },
  /** Comme le vrai service : confirme une réservation en attente, refuse une annulée ou expirée. */
  async confirm(reference) {
    if (this.down) throw new HttpError(503, "Service de réservation indisponible");
    const booking = bookings.get(reference);
    this.confirmed.push(reference);
    if (booking.status === "PENDING") booking.status = "CONFIRMED";
    return booking.status === "CONFIRMED";
  },
  confirmed: [],
};

/** Faux Stripe : sessions Checkout en mémoire, que le test marque payées ou expirées. */
const stripe = {
  publishableKey: "pk_test_site",
  sessions: new Map(),
  refunds: [],
  down: false,
  async createCheckout(request) {
    if (this.down) throw new HttpError(502, "Stripe ne répond pas");
    const id = `cs_test_${this.sessions.size + 1}`;
    this.sessions.set(id, { id, request, paid: false, expired: false, paymentIntent: null });
    return { id, clientSecret: `${id}_secret_x` };
  },
  async getCheckout(id) {
    if (this.down) throw new HttpError(502, "Stripe ne répond pas");
    const { paid, expired, paymentIntent } = this.sessions.get(id);
    return { id, paid, expired, paymentIntent };
  },
  async expireCheckout(id) {
    const session = this.sessions.get(id);
    if (session.paid) return false;
    session.expired = true;
    return true;
  },
  async refund(paymentIntent, key) {
    if (!this.refunds.some((refund) => refund.key === key)) this.refunds.push({ paymentIntent, key });
  },
  pay(id) {
    Object.assign(this.sessions.get(id), { paid: true, paymentIntent: `pi_${id}` });
  },
};

const sent = [];
const notifications = { send: (template, to, data) => sent.push({ template, to, data }) };

function addBooking(reference, overrides = {}) {
  bookings.set(reference, {
    reference,
    email: EMAIL,
    status: "PENDING",
    expiresAt: minutes(15).toISOString(),
    customerName: "Camille Martin",
    customerPhone: "+33 6 12 34 56 78",
    totalCents: 7700,
    tickets: [
      { tier: "Tarif plein", quantity: 2, unitPriceCents: 2900 },
      { tier: "Tarif réduit", quantity: 1, unitPriceCents: 1900 },
    ],
    performance: { eventTitle: "Tout va très bien", startsAt: "2026-06-21T19:00:00Z", venue: "Le Petit Rideau", city: "Marseille" },
    ...overrides,
  });
}

let container;
let pool;
let app;

const options = (overrides = {}) => ({
  pool,
  bookings: fakeBookings,
  notifications,
  gateway: stripe,
  siteUrl: "http://site.test",
  now: () => clock,
  logger: false,
  ...overrides,
});

before(async () => {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  pool = createPool({ databaseUrl: container.getConnectionUri() });
  await migrate(pool, { info() {} });
  await migrate(pool, { info() {} }); // une deuxième fois ne change rien
  app = buildApp(options());
});

after(async () => {
  await app?.close();
  await pool?.end();
  await container?.stop();
});

beforeEach(async () => {
  await pool.query("TRUNCATE payment");
  bookings.clear();
  sent.length = 0;
  stripe.sessions.clear();
  stripe.refunds.length = 0;
  stripe.down = false;
  fakeBookings.down = false;
  fakeBookings.confirmed.length = 0;
  clock = NOW;
  addBooking("ABCD2345");
});

const checkout = (reference, body = { email: EMAIL }) =>
  app.inject({ method: "POST", url: `/api/payment/bookings/${reference}/checkout`, payload: body });
const state = (reference, email = EMAIL) =>
  app.inject({ url: `/api/payment/bookings/${reference}?email=${encodeURIComponent(email)}` });
const refund = (reference, email = EMAIL) =>
  app.inject({ method: "POST", url: `/api/payment/bookings/${reference}/refund`, payload: { email } });

describe("paiement par Stripe Checkout", () => {
  test("session ouverte, payée chez Stripe, puis vue comme payée au retour", async () => {
    assert.equal((await state("ABCD2345")).json().status, "UNPAID");

    const opened = await checkout("abcd2345");
    assert.equal(opened.statusCode, 200);
    // Le site reçoit de quoi afficher le formulaire Stripe dans sa page, et rien de secret.
    assert.deepEqual(opened.json(), { clientSecret: "cs_test_1_secret_x", publishableKey: "pk_test_site" });

    const { request } = stripe.sessions.get("cs_test_1");
    assert.equal(request.reference, "ABCD2345");
    assert.deepEqual(request.customer, { name: "Camille Martin", email: EMAIL, phone: "+33 6 12 34 56 78" });
    assert.deepEqual(
      request.lines.map(({ name, quantity, unitAmountCents }) => [name, quantity, unitAmountCents]),
      [["Tout va très bien, Tarif plein", 2, 2900], ["Tout va très bien, Tarif réduit", 1, 1900]],
    );
    assert.equal(request.returnUrl, "http://site.test/reservations/ABCD2345?paiement=retour");
    assert.equal((await state("ABCD2345")).json().status, "PENDING");

    stripe.pay("cs_test_1");
    const paid = (await state("ABCD2345")).json();
    assert.equal(paid.status, "PAID");
    assert.equal(paid.amountCents, 7700);
    assert.equal((await state("ABCD2345")).json().status, "PAID");

    // Supervision : les requêtes et le paiement sont comptés pour Prometheus.
    const metrics = await app.inject({ url: "/metrics" });
    assert.equal(metrics.statusCode, 200);
    assert.match(metrics.body, /billetterie_payments_total\{[^}]*event="paid"[^}]*\} 1/);
    assert.match(metrics.body, /billetterie_payments_amount_cents_total\{[^}]*event="paid"[^}]*\} 7700/);
    assert.match(metrics.body, /http_server_requests_seconds_count\{[^}]*uri="\/api\/payment\/bookings\/:reference\/checkout"[^}]*\}/);
    assert.match(metrics.body, /application="payment-service"/);
    assert.match(metrics.body, /nodejs_eventloop_lag_seconds/);
    // La réservation est confirmée une seule fois ; c'est le service de réservation qui envoie l'e-mail.
    assert.deepEqual(fakeBookings.confirmed, ["ABCD2345"]);
    assert.equal(bookings.get("ABCD2345").status, "CONFIRMED");
    assert.deepEqual(sent, []);

    assert.equal((await checkout("ABCD2345")).statusCode, 409);
  });

  test("route interne : l'état du paiement sans e-mail", async () => {
    const internal = (ref) => app.inject({ url: `/internal/bookings/${ref}` }).then((r) => r.json().status);
    assert.equal(await internal("abcd2345"), "UNPAID");
    await checkout("ABCD2345");
    stripe.pay("cs_test_1");
    await state("ABCD2345");
    assert.equal(await internal("ABCD2345"), "PAID");
  });

  test("une session expirée laisse la réservation à payer", async () => {
    await checkout("ABCD2345");
    stripe.sessions.get("cs_test_1").expired = true;
    assert.equal((await state("ABCD2345")).json().status, "UNPAID");
    const { rows } = await pool.query("SELECT status FROM payment");
    assert.deepEqual(rows, [{ status: "EXPIRED" }]);
  });

  test("payée deux fois (deux onglets) : le second paiement est remboursé d'office", async () => {
    await checkout("ABCD2345");
    await checkout("ABCD2345");
    stripe.pay("cs_test_1");
    stripe.pay("cs_test_2");

    assert.equal((await state("ABCD2345")).json().status, "PAID");
    assert.equal(stripe.refunds.length, 1);
    const { rows } = await pool.query("SELECT status FROM payment ORDER BY status");
    assert.deepEqual(rows.map(({ status }) => status), ["DUPLICATE_REFUNDED", "SUCCEEDED"]);
    assert.deepEqual(fakeBookings.confirmed, ["ABCD2345"]);
  });

  test("refus : mauvais e-mail, réservation annulée ou passée, champ en trop", async () => {
    addBooking("CANCELD2", { status: "CANCELLED" });
    addBooking("PAYEE234", { status: "CONFIRMED" });
    addBooking("EXPIRE23", { status: "EXPIRED" });
    addBooking("DELAI234", { expiresAt: minutes(-1).toISOString() });
    addBooking("PASSE234", { performance: { eventTitle: "x", startsAt: "2026-05-01T19:00:00Z", venue: "v", city: "c" } });

    assert.equal((await checkout("ABCD2345", { email: "autre@example.com" })).statusCode, 404);
    assert.equal((await checkout("CANCELD2")).statusCode, 409);
    assert.equal((await checkout("PAYEE234")).statusCode, 409);
    assert.equal((await checkout("EXPIRE23")).json().detail, "Délai de paiement dépassé : les places ont été remises en vente");
    assert.equal((await checkout("DELAI234")).statusCode, 409);
    assert.equal((await checkout("PASSE234")).statusCode, 409);
    assert.equal((await checkout("ABCD2345", { email: EMAIL, card: "4242424242424242" })).statusCode, 400);
    assert.equal((await state("ABCD2345", "autre@example.com")).statusCode, 404);
    assert.equal(stripe.sessions.size, 0);
  });

  test("remboursement après annulation, une seule fois", async () => {
    await checkout("ABCD2345");
    stripe.pay("cs_test_1");
    assert.equal((await state("ABCD2345")).json().status, "PAID"); // retour du client : réservation confirmée
    assert.equal((await refund("ABCD2345")).statusCode, 409); // pas encore annulée

    bookings.get("ABCD2345").status = "CANCELLED";
    const first = await refund("ABCD2345");
    assert.equal(first.statusCode, 200);
    assert.equal(first.json().status, "REFUNDED");
    assert.equal((await refund("ABCD2345")).json().status, "REFUNDED");
    assert.deepEqual(stripe.refunds.map(({ paymentIntent }) => paymentIntent), ["pi_cs_test_1"]);
    assert.deepEqual(sent.map(({ template }) => template), ["payment-refunded"]);
  });

  test("onglet fermé après paiement : la tâche de fond confirme la réservation", async () => {
    await checkout("ABCD2345");
    stripe.pay("cs_test_1");
    fakeBookings.down = true;
    await app.sweep(); // service de réservation injoignable : nouvel essai au passage suivant
    assert.equal(bookings.get("ABCD2345").status, "PENDING");
    fakeBookings.down = false;
    await app.sweep();
    assert.equal(bookings.get("ABCD2345").status, "CONFIRMED");
    await app.sweep();
    assert.deepEqual(fakeBookings.confirmed, ["ABCD2345"]);
    const { rows } = await pool.query("SELECT status, booking_confirmed_at FROM payment");
    assert.equal(rows[0].status, "SUCCEEDED");
    assert.ok(rows[0].booking_confirmed_at);
  });

  test("délai de 15 minutes écoulé : la session Stripe est fermée", async () => {
    await checkout("ABCD2345");
    clock = minutes(10);
    await app.sweep();
    assert.equal(stripe.sessions.get("cs_test_1").expired, false);
    clock = minutes(15);
    await app.sweep();
    assert.equal(stripe.sessions.get("cs_test_1").expired, true);
    assert.equal((await state("ABCD2345")).json().status, "UNPAID");
    assert.deepEqual(fakeBookings.confirmed, []);
  });

  test("paiement arrivé après la remise en vente des places : remboursé d'office", async () => {
    await checkout("ABCD2345");
    stripe.pay("cs_test_1");
    bookings.get("ABCD2345").status = "EXPIRED";
    await app.sweep();
    const { rows } = await pool.query("SELECT status, refunded_at FROM payment");
    assert.equal(rows[0].status, "LATE_REFUNDED");
    assert.ok(rows[0].refunded_at);
    assert.deepEqual(stripe.refunds.map(({ paymentIntent }) => paymentIntent), ["pi_cs_test_1"]);
    assert.deepEqual(sent.map(({ template, to }) => [template, to]), [["payment-refunded", EMAIL]]);
    assert.equal((await state("ABCD2345")).json().status, "REFUNDED");
  });

  test("rien à rembourser sans paiement", async () => {
    bookings.get("ABCD2345").status = "CANCELLED";
    assert.equal((await refund("ABCD2345")).statusCode, 404);
  });

  test("services injoignables : réservation 503, Stripe 502, mais l'état reste lisible", async () => {
    fakeBookings.down = true;
    assert.equal((await checkout("ABCD2345")).statusCode, 503);
    fakeBookings.down = false;
  fakeBookings.confirmed.length = 0;
  clock = NOW;

    stripe.down = true;
    const response = await checkout("ABCD2345");
    assert.equal(response.statusCode, 502);
    assert.equal(response.headers["content-type"], "application/problem+json; charset=utf-8");
    assert.equal((await state("ABCD2345")).json().status, "UNPAID");
  });

  test("sans clé Stripe, le paiement en ligne est désactivé", async () => {
    const offline = buildApp(options({ gateway: null }));
    const response = await offline.inject({ method: "POST", url: "/api/payment/bookings/ABCD2345/checkout", payload: { email: EMAIL } });
    assert.equal(response.statusCode, 503);
    const current = await offline.inject({ url: `/api/payment/bookings/ABCD2345?email=${EMAIL}` });
    assert.equal(current.json().online, false);
    await offline.close();
  });

  test("une clé Stripe de production est refusée", () => {
    assert.throws(() => assertTestKey("sk_live_123"));
    assert.throws(() => assertTestKey("rk_live_123"));
    assert.doesNotThrow(() => assertTestKey("sk_test_123"));
    assert.throws(() => assertPublishableTestKey("pk_live_123"));
    assert.throws(() => assertPublishableTestKey(""));
    assert.doesNotThrow(() => assertPublishableTestKey("pk_test_123"));
  });

  test("sondes de santé", async () => {
    assert.equal((await app.inject("/health/live")).statusCode, 200);
    assert.equal((await app.inject("/health/ready")).statusCode, 200);
  });
});
