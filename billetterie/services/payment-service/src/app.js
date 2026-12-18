import Fastify from "fastify";
import { HttpError } from "./clients.js";
import { createMetrics } from "./metrics.js";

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
  // LATE_REFUNDED : payé après la fin du délai, et remboursé d'office.
  const paid = rows.find(({ status }) => ["SUCCEEDED", "REFUNDED", "LATE_REFUNDED"].includes(status));
  const pending = rows.some(({ status }) => status === "PENDING");
  return {
    reference: booking.reference,
    status: paid ? (paid.status === "SUCCEEDED" ? "PAID" : "REFUNDED") : pending ? "PENDING" : "UNPAID",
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
  const metrics = createMetrics("payment-service");

  // Toutes les requêtes, sauf les sondes de Kubernetes et la lecture des métriques elle-même.
  app.addHook("onResponse", async (request, reply) => {
    const uri = request.routeOptions.url ?? "UNKNOWN";
    if (uri.startsWith("/health") || uri === "/metrics") return;
    metrics.request(request.method, uri, reply.statusCode, reply.elapsedTime / 1000);
  });
  app.get("/metrics", async (request, reply) => {
    reply.type(metrics.registry.contentType);
    return metrics.registry.metrics();
  });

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

  /** Le paiement a réussi chez Stripe : enregistré, puis la réservation est confirmée. */
  async function markPaid(row, paymentIntent) {
    try {
      const { rows: updated } = await pool.query(
        "UPDATE payment SET status = 'SUCCEEDED', paid_at = now(), payment_intent_id = $2 WHERE id = $1 AND status = 'PENDING' RETURNING *",
        [row.id, paymentIntent],
      );
      if (updated.length) {
        metrics.payment("paid", updated[0].amount_cents);
        await confirmBooking(updated[0]);
      }
    } catch (error) {
      if (error.code !== "23505") throw error;
      // Déjà payée par une autre session : ce second paiement est remboursé tout de suite.
      await gateway.refund(paymentIntent, `duplicate-${row.checkout_session_id}`);
      await pool.query(
        "UPDATE payment SET status = 'DUPLICATE_REFUNDED', paid_at = now(), refunded_at = now(), payment_intent_id = $2 WHERE id = $1",
        [row.id, paymentIntent],
      );
      metrics.payment("duplicate_refunded", row.amount_cents);
      app.log.warn({ reference: row.booking_reference }, "Double paiement remboursé");
    }
  }

  /**
   * Demande au service de réservation de confirmer la réservation payée (c'est lui qui envoie l'e-mail
   * avec les billets). S'il refuse, les places ont été remises en vente : le client est remboursé.
   */
  async function confirmBooking(row) {
    if (await bookings.confirm(row.booking_reference)) {
      await pool.query("UPDATE payment SET booking_confirmed_at = now() WHERE id = $1", [row.id]);
      return;
    }
    await gateway.refund(row.payment_intent_id, `late-${row.id}`);
    const { rowCount } = await pool.query(
      "UPDATE payment SET status = 'LATE_REFUNDED', refunded_at = now() WHERE id = $1 AND status = 'SUCCEEDED'",
      [row.id],
    );
    if (rowCount) metrics.payment("late_refunded", row.amount_cents);
    app.log.warn({ reference: row.booking_reference }, "Paiement arrivé après la fin du délai : remboursé");
    const booking = rowCount && row.customer_email ? await bookings.get(row.booking_reference) : null;
    if (booking) notifications.send("payment-refunded", row.customer_email, mailData(booking, row.amount_cents));
  }

  /**
   * Fait avancer un paiement d'après Stripe : payé, expiré, ou à fermer parce que le délai pour payer
   * est écoulé. Pas de webhook : c'est fait à chaque consultation et par la tâche de fond (sweep).
   */
  async function follow(row) {
    if (row.status === "SUCCEEDED") return confirmBooking(row);
    const session = await gateway.getCheckout(row.checkout_session_id);
    if (session.paid) return markPaid(row, session.paymentIntent);
    const late = row.hold_expires_at && new Date(row.hold_expires_at) <= now();
    if (session.expired || (late && (await gateway.expireCheckout(row.checkout_session_id)))) {
      const { rowCount } = await pool.query("UPDATE payment SET status = 'EXPIRED' WHERE id = $1 AND status = 'PENDING'", [row.id]);
      if (rowCount) metrics.payment("expired");
    }
  }

  const toFollow = (row) => row.status === "PENDING" || (row.status === "SUCCEEDED" && !row.booking_confirmed_at);

  async function sync(reference) {
    if (!gateway) return;
    for (const row of (await rows(reference)).filter(toFollow)) await follow(row);
  }

  /** Tâche de fond : suit tous les paiements en cours, même si le client a fermé l'onglet. */
  let sweeping = false;
  app.decorate("sweep", async () => {
    if (!gateway || sweeping) return;
    sweeping = true;
    try {
      const { rows: open } = await pool.query(
        `SELECT * FROM payment WHERE status = 'PENDING' OR (status = 'SUCCEEDED' AND booking_confirmed_at IS NULL)
         ORDER BY created_at LIMIT 100`,
      );
      for (const row of open) {
        try {
          await follow(row);
        } catch (error) {
          app.log.warn({ err: error, reference: row.booking_reference }, "Paiement non suivi, nouvel essai plus tard");
        }
      }
    } finally {
      sweeping = false;
    }
  });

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
        await sync(booking.reference);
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

  // Ouvre une session Stripe Checkout intégrée : le site affiche le formulaire de Stripe dans sa page.
  // La carte est saisie dans le cadre de Stripe : elle ne passe jamais par nos serveurs.
  app.post("/api/payment/bookings/:reference/checkout", { schema: { params, body: emailBody } }, async (request) => {
    const stripe = requireGateway();
    const mail = request.body.email;
    const booking = await bookingOr404(request.params.reference.toUpperCase(), mail);
    if (booking.status === "CANCELLED") throw new HttpError(409, "Cette réservation est annulée");
    if (booking.status === "CONFIRMED") throw new HttpError(409, "Cette réservation est déjà payée");
    if (booking.status === "EXPIRED" || (booking.expiresAt && new Date(booking.expiresAt) <= now())) {
      throw new HttpError(409, "Délai de paiement dépassé : les places ont été remises en vente");
    }
    if (new Date(booking.performance.startsAt) <= now()) throw new HttpError(409, "La représentation a déjà commencé");

    await sync(booking.reference);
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
      returnUrl: `${back}?paiement=retour`,
    });
    await pool.query(
      `INSERT INTO payment (booking_reference, amount_cents, status, checkout_session_id, customer_email, hold_expires_at)
       VALUES ($1, $2, 'PENDING', $3, $4, $5)`,
      [booking.reference, booking.totalCents, session.id, mail.toLowerCase(), booking.expiresAt ?? null],
    );
    metrics.payment("opened");
    return { clientSecret: session.clientSecret, publishableKey: stripe.publishableKey };
  });

  // Rembourse une réservation annulée. Stripe ne rembourse qu'une fois grâce à la clé d'idempotence.
  app.post("/api/payment/bookings/:reference/refund", { schema: { params, body: emailBody } }, async (request) => {
    const mail = request.body.email;
    const booking = await bookingOr404(request.params.reference.toUpperCase(), mail);
    if (booking.status !== "CANCELLED") throw new HttpError(409, "Annulez d'abord la réservation");

    const stripe = requireGateway();
    await sync(booking.reference);
    const paid = (await rows(booking.reference)).find(({ status }) => ["SUCCEEDED", "REFUNDED", "LATE_REFUNDED"].includes(status));
    if (!paid) throw new HttpError(404, "Aucun paiement à rembourser pour cette réservation");

    if (paid.status === "SUCCEEDED") {
      await stripe.refund(paid.payment_intent_id, `refund-${paid.id}`);
      const { rowCount } = await pool.query(
        "UPDATE payment SET status = 'REFUNDED', refunded_at = now() WHERE id = $1 AND status = 'SUCCEEDED'",
        [paid.id],
      );
      if (rowCount) {
        metrics.payment("refunded", paid.amount_cents);
        notifications.send("payment-refunded", mail, mailData(booking, paid.amount_cents));
      }
    }
    return view(booking, await rows(booking.reference));
  });

  return app;
}
