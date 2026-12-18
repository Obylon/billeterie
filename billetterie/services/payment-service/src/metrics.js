import client from "prom-client";

/** SUCCESS, CLIENT_ERROR… : les mêmes valeurs que les services Spring, pour un tableau de bord commun. */
const outcome = (status) =>
  status >= 500 ? "SERVER_ERROR" : status >= 400 ? "CLIENT_ERROR" : status >= 300 ? "REDIRECTION" : "SUCCESS";

/**
 * Métriques Prometheus du service, sur GET /metrics : processus Node (CPU, mémoire, boucle d'événements),
 * requêtes HTTP au même format que les services Spring (http_server_requests_seconds), et paiements.
 */
export function createMetrics(application) {
  const registry = new client.Registry();
  registry.setDefaultLabels({ application });
  client.collectDefaultMetrics({ register: registry });

  const requests = new client.Histogram({
    name: "http_server_requests_seconds",
    help: "Durée des requêtes HTTP",
    labelNames: ["method", "uri", "status", "outcome"],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
    registers: [registry],
  });
  const payments = new client.Counter({
    name: "billetterie_payments_total",
    help: "Paiements par étape : ouverts, payés, remboursés, expirés",
    labelNames: ["event"],
    registers: [registry],
  });
  const amount = new client.Counter({
    name: "billetterie_payments_amount_cents_total",
    help: "Montants encaissés et remboursés, en centimes",
    labelNames: ["event"],
    registers: [registry],
  });

  // Chaque compteur existe à 0 dès le démarrage : sinon Prometheus le découvre déjà à 1 et increase()
  // ne compte pas ce premier paiement.
  for (const event of ["opened", "paid", "duplicate_refunded", "late_refunded", "expired", "refunded"]) {
    payments.inc({ event }, 0);
    amount.inc({ event }, 0);
  }

  return {
    registry,
    /** Une requête terminée ; uri est la route (/api/payment/bookings/:reference), jamais l'adresse réelle. */
    request(method, uri, status, seconds) {
      requests.observe({ method, uri, status: String(status), outcome: outcome(status) }, seconds);
    },
    payment(event, cents = 0) {
      payments.inc({ event });
      if (cents) amount.inc({ event }, cents);
    },
  };
}
