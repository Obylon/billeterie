import Stripe from "stripe";
import { HttpError } from "./clients.js";

/** Refuse toute clé de production : ce service ne doit encaisser que des paiements de test. */
export function assertTestKey(key) {
  if (/^(sk|rk)_live_/.test(key ?? "")) {
    throw new Error("STRIPE_SECRET_KEY est une clé de production : seules les clés de test (sk_test_…) sont acceptées");
  }
}

/** Traduit une erreur du SDK Stripe en message utile, et la garde dans les logs. */
const unavailable = (error) => {
  console.error(JSON.stringify({ level: 50, msg: "Erreur Stripe", type: error?.type, code: error?.code, message: error?.message }));
  switch (error?.type) {
    case "StripeAuthenticationError":
      return new HttpError(502, "Stripe refuse la clé configurée : vérifiez STRIPE_SECRET_KEY (clé secrète de test sk_test_…)");
    case "StripePermissionError":
      return new HttpError(502, "La clé Stripe n'a pas les droits nécessaires (Checkout, remboursements)");
    case "StripeConnectionError":
      return new HttpError(502, "Stripe injoignable depuis le serveur : vérifiez l'accès Internet du cluster vers api.stripe.com");
    case "StripeInvalidRequestError":
      return new HttpError(502, `Stripe : ${error.message}`);
    default:
      return new HttpError(502, "Stripe ne répond pas");
  }
};

/** Ce que le service attend d'un prestataire de paiement : ici Stripe Checkout, remplaçable dans les tests. */
export function stripeGateway(secretKey) {
  assertTestKey(secretKey);
  const stripe = new Stripe(secretKey, {
    maxNetworkRetries: 2,
    timeout: 10_000,
    httpClient: Stripe.createFetchHttpClient(),
  });

  return {
    async createCheckout({ reference, email, lines, successUrl, cancelUrl }) {
      try {
        const session = await stripe.checkout.sessions.create(
          {
            mode: "payment",
            customer_email: email,
            client_reference_id: reference,
            metadata: { reference },
            payment_intent_data: { metadata: { reference } },
            line_items: lines.map(({ name, description, quantity, unitAmountCents }) => ({
              quantity,
              price_data: { currency: "eur", unit_amount: unitAmountCents, product_data: { name, description } },
            })),
            success_url: successUrl,
            cancel_url: cancelUrl,
            expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
            locale: "fr",
          },
        );
        return { id: session.id, url: session.url };
      } catch (error) {
        throw unavailable(error);
      }
    },

    async getCheckout(id) {
      try {
        const session = await stripe.checkout.sessions.retrieve(id);
        return {
          id: session.id,
          paid: session.payment_status === "paid",
          expired: session.status === "expired",
          paymentIntent: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null,
        };
      } catch (error) {
        throw unavailable(error);
      }
    },

    async refund(paymentIntent, idempotencyKey) {
      try {
        await stripe.refunds.create({ payment_intent: paymentIntent }, { idempotencyKey });
      } catch (error) {
        if (error?.code === "charge_already_refunded") return;
        throw unavailable(error);
      }
    },
  };
}
