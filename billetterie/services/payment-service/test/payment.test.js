import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { buildApp } from "../src/app.js";
import { HttpError } from "../src/clients.js";
import { createPool, migrate } from "../src/db.js";
import { assertTestKey } from "../src/stripe.js";

const NOW = new Date("2026-06-01T12:00:00Z");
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
};

/** Faux Stripe : sessions Checkout en mémoire, que le test marque payées ou expirées. */
const stripe = {
  sessions: new Map(),
  refunds: [],
  down: false,
  async createCheckout(request) {
    if (this.down) throw new HttpError(502, "Stripe ne répond pas");
    const id = `cs_test_${this.sessions.size + 1}`;
    this.sessions.set(id, { id, request, paid: false, expired: false, paymentIntent: null });
    return { id, url: `https://checkout.stripe.com/c/pay/${id}` };
  },
  async getCheckout(id) {
    if (this.down) throw new HttpError(502, "Stripe ne répond pas");
    const { paid, expired, paymentIntent } = this.sessions.get(id);
    return { id, paid, expired, paymentIntent };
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
    status: "CONFIRMED",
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
  now: () => NOW,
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
    assert.match(opened.json().url, /^https:\/\/checkout\.stripe\.com\//);

    const { request } = stripe.sessions.get("cs_test_1");
    assert.equal(request.reference, "ABCD2345");
    assert.deepEqual(request.customer, { name: "Camille Martin", email: EMAIL, phone: "+33 6 12 34 56 78" });
    assert.deepEqual(
      request.lines.map(({ name, quantity, unitAmountCents }) => [name, quantity, unitAmountCents]),
      [["Tout va très bien, Tarif plein", 2, 2900], ["Tout va très bien, Tarif réduit", 1, 1900]],
    );
    assert.equal(request.successUrl, "http://site.test/reservations/ABCD2345?paiement=retour");
    assert.equal((await state("ABCD2345")).json().status, "PENDING");

    stripe.pay("cs_test_1");
    const paid = (await state("ABCD2345")).json();
    assert.equal(paid.status, "PAID");
    assert.equal(paid.amountCents, 7700);
    assert.equal((await state("ABCD2345")).json().status, "PAID");
    assert.deepEqual(sent.map(({ template, to }) => [template, to]), [["payment-succeeded", EMAIL]]);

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
    assert.equal(sent.length, 1);
  });

  test("refus : mauvais e-mail, réservation annulée ou passée, champ en trop", async () => {
    addBooking("CANCELD2", { status: "CANCELLED" });
    addBooking("PASSE234", { performance: { eventTitle: "x", startsAt: "2026-05-01T19:00:00Z", venue: "v", city: "c" } });

    assert.equal((await checkout("ABCD2345", { email: "autre@example.com" })).statusCode, 404);
    assert.equal((await checkout("CANCELD2")).statusCode, 409);
    assert.equal((await checkout("PASSE234")).statusCode, 409);
    assert.equal((await checkout("ABCD2345", { email: EMAIL, card: "4242424242424242" })).statusCode, 400);
    assert.equal((await state("ABCD2345", "autre@example.com")).statusCode, 404);
    assert.equal(stripe.sessions.size, 0);
  });

  test("remboursement après annulation, une seule fois", async () => {
    await checkout("ABCD2345");
    stripe.pay("cs_test_1");
    assert.equal((await refund("ABCD2345")).statusCode, 409); // pas encore annulée

    bookings.get("ABCD2345").status = "CANCELLED";
    const first = await refund("ABCD2345");
    assert.equal(first.statusCode, 200);
    assert.equal(first.json().status, "REFUNDED");
    assert.equal((await refund("ABCD2345")).json().status, "REFUNDED");
    assert.deepEqual(stripe.refunds.map(({ paymentIntent }) => paymentIntent), ["pi_cs_test_1"]);
    assert.deepEqual(sent.map(({ template }) => template), ["payment-succeeded", "payment-refunded"]);
  });

  test("rien à rembourser sans paiement", async () => {
    bookings.get("ABCD2345").status = "CANCELLED";
    assert.equal((await refund("ABCD2345")).statusCode, 404);
  });

  test("services injoignables : réservation 503, Stripe 502, mais l'état reste lisible", async () => {
    fakeBookings.down = true;
    assert.equal((await checkout("ABCD2345")).statusCode, 503);
    fakeBookings.down = false;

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
  });

  test("sondes de santé", async () => {
    assert.equal((await app.inject("/health/live")).statusCode, 200);
    assert.equal((await app.inject("/health/ready")).statusCode, 200);
  });
});
