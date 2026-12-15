import Fastify from "fastify";
import { HttpError } from "./clients.js";

const reference = { type: "string", pattern: "^[A-Za-z0-9]{1,16}$" };
const email = { type: "string", minLength: 3, maxLength: 254 };
const params = { type: "object", properties: { reference } };
const emailBody = { type: "object", required: ["email"], additionalProperties: false, properties: { email } };

const TITLES = { 400: "Bad Request", 404: "Not Found", 409: "Conflict", 500: "Internal Server Error", 502: "Bad Gateway", 503: "Service Unavailable" };

const problem = (reply, status, detail) =>
  reply.code(status).type("application/problem+json").send({ title: TITLES[status] ?? "Erreur", status, detail });

/** Ce que l'e-mail doit dire, tiré de la réservation. */
const mailData = (booking, amountCents) => ({
  reference: booking.reference,
  customerName: booking.customerName,
  eventTitle: booking.performance.eventTitle,
  startsAt: booking.performance.startsAt,
  venue: booking.performance.venue,
  city: booking.performance.city,
  amountCents,
});

/** État du paiement d'une réservation, à partir de ses sessions Checkout (la plus récente d'abord). */
function view(booking, rows) {
  const paid = rows.find(({ status }) => status === "SUCCEEDED" || status === "REFUNDED");
  const pending = rows.some(({ status }) => status === "PENDING");
  return {
    reference: booking.reference,
    status: paid ? (paid.status === "REFUNDED" ? "REFUNDED" : "PAID") : pending ? "PENDING" : "UNPAID",
    amountCents: paid ? paid.amount_cents : booking.totalCents,
    paidAt: paid?.paid_at ?? null,
    refundedAt: paid?.refunded_at ?? null,
  };
}

/**
 * @param gateway prestataire de paiement (Stripe), ou null si aucune clé n'est configurée
 * @param siteUrl adresse publique du site, pour le retour depuis la page de paiement Stripe
 */
export function buildApp({ pool, bookings, notifications, gateway, siteUrl, now = () => new Date(), logger = true }) {
  const app = Fastify({ logger, ajv: { customOptions: { removeAdditional: false, coerceTypes: false } } });

  const rows = async (ref) =>
    (await pool.query("SELECT * FROM payment WHERE booking_reference = $1 ORDER BY created_at DESC", [ref])).rows;

  async function bookingOr404(ref, mail) {
    const booking = await bookings.find(ref, mail);
    if (!booking) throw new HttpError(404, "Réservation introuvable");
    return booking;
  }

  function requireGateway() {
    if (!gateway) throw new HttpError(503, "Paiement en ligne non configuré (clé Stripe absente)");
    return gateway;
  }

  /**
   * Met à jour les sessions en attente d'après Stripe. Pas besoin de webhook : c'est fait au retour du client
   * sur le site et à chaque consultation, ce qui couvre aussi l'onglet fermé avant le retour.
   */
  async function sync(booking, mail) {
    if (!gateway) return;
    const pending = (await rows(booking.reference)).filter(({ status }) => status === "PENDING");
    for (const row of pending) {
      const session = await gateway.getCheckout(row.checkout_session_id);
      if (session.expired) {
        await pool.query("UPDATE payment SET status = 'EXPIRED' WHERE id = $1 AND status = 'PENDING'", [row.id]);
      } else if (session.paid) {
        try {
          const { rowCount } = await pool.query(
            "UPDATE payment SET status = 'SUCCEEDED', paid_at = now(), payment_intent_id = $2 WHERE id = $1 AND status = 'PENDING'",
            [row.id, session.paymentIntent],
          );
          if (rowCount) notifications.send("payment-succeeded", mail, mailData(booking, row.amount_cents));
        } catch (error) {
          if (error.code !== "23505") throw error;
          // Déjà payée par une autre session : ce second paiement est remboursé tout de suite.
          await gateway.refund(session.paymentIntent, `duplicate-${row.checkout_session_id}`);
          await pool.query(
            "UPDATE payment SET status = 'DUPLICATE_REFUNDED', paid_at = now(), refunded_at = now(), payment_intent_id = $2 WHERE id = $1",
            [row.id, session.paymentIntent],
          );
          app.log.warn({ reference: booking.reference }, "Double paiement remboursé");
        }
      }
    }
  }

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) return problem(reply, error.status, error.message);
    if (error.validation) return problem(reply, 400, "Requête invalide");
    request.log.error(error);
    return problem(reply, 500, "Erreur interne");
  });
  app.setNotFoundHandler((request, reply) => problem(reply, 404, "Route inconnue"));

  app.get("/health/live", async () => ({ status: "UP" }));
  app.get("/health/ready", async (request, reply) => {
    try {
      await pool.query("SELECT 1");
      return { status: "UP" };
    } catch {
      return reply.code(503).send({ status: "DOWN" });
    }
  });

  app.get(
    "/api/payment/bookings/:reference",
    { schema: { params, querystring: { type: "object", required: ["email"], properties: { email } } } },
    async (request, reply) => {
      const booking = await bookingOr404(request.params.reference.toUpperCase(), request.query.email);
      try {
        await sync(booking, request.query.email);
      } catch (error) {
        request.log.warn({ err: error }, "Stripe injoignable : état non rafraîchi");
      }
      reply.header("Cache-Control", "no-store");
      return { ...view(booking, await rows(booking.reference)), online: Boolean(gateway) };
    },
  );

  // Pour les services du cluster (contrôle des billets) : l'état sans e-mail ni appel à Stripe.
  // La gateway ne route que /api/payment/**, et la NetworkPolicy limite qui joint ce service.
  app.get("/internal/bookings/:reference", { schema: { params } }, async (request) => {
    const ref = request.params.reference.toUpperCase();
    const { status } = view({ reference: ref, totalCents: 0 }, await rows(ref));
    return { reference: ref, status };
  });

  // Ouvre une session Stripe Checkout : le client paie sur la page de Stripe, jamais sur notre site.
  app.post("/api/payment/bookings/:reference/checkout", { schema: { params, body: emailBody } }, async (request) => {
    const stripe = requireGateway();
    const mail = request.body.email;
    const booking = await bookingOr404(request.params.reference.toUpperCase(), mail);
    if (booking.status === "CANCELLED") throw new HttpError(409, "Cette réservation est annulée");
    if (new Date(booking.performance.startsAt) <= now()) throw new HttpError(409, "La représentation a déjà commencé");

    await sync(booking, mail);
    const { status } = view(booking, await rows(booking.reference));
    if (status === "PAID" || status === "REFUNDED") throw new HttpError(409, "Cette réservation est déjà payée");

    const { performance } = booking;
    const back = `${siteUrl}/reservations/${booking.reference}`;
    const session = await stripe.createCheckout({
      reference: booking.reference,
      customer: { name: booking.customerName, email: mail, phone: booking.customerPhone ?? null },
      lines: booking.tickets.map(({ tier, quantity, unitPriceCents }) => ({
        name: `${performance.eventTitle}, ${tier}`,
        description: `${performance.venue}, ${performance.city} (réservation ${booking.reference})`,
        quantity,
        unitAmountCents: unitPriceCents,
      })),
      successUrl: `${back}?paiement=retour`,
      cancelUrl: `${back}?paiement=abandon`,
    });
    await pool.query(
      "INSERT INTO payment (booking_reference, amount_cents, status, checkout_session_id) VALUES ($1, $2, 'PENDING', $3)",
      [booking.reference, booking.totalCents, session.id],
    );
    return { url: session.url };
  });

  // Rembourse une réservation annulée. Stripe ne rembourse qu'une fois grâce à la clé d'idempotence.
  app.post("/api/payment/bookings/:reference/refund", { schema: { params, body: emailBody } }, async (request) => {
    const mail = request.body.email;
    const booking = await bookingOr404(request.params.reference.toUpperCase(), mail);
    if (booking.status !== "CANCELLED") throw new HttpError(409, "Annulez d'abord la réservation");

    const stripe = requireGateway();
    await sync(booking, mail);
    const paid = (await rows(booking.reference)).find(({ status }) => status === "SUCCEEDED" || status === "REFUNDED");
    if (!paid) throw new HttpError(404, "Aucun paiement à rembourser pour cette réservation");

    if (paid.status === "SUCCEEDED") {
      await stripe.refund(paid.payment_intent_id, `refund-${paid.id}`);
      const { rowCount } = await pool.query(
        "UPDATE payment SET status = 'REFUNDED', refunded_at = now() WHERE id = $1 AND status = 'SUCCEEDED'",
        [paid.id],
      );
      if (rowCount) notifications.send("payment-refunded", mail, mailData(booking, paid.amount_cents));
    }
    return view(booking, await rows(booking.reference));
  });

  return app;
}
