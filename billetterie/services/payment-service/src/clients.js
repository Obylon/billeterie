export class HttpError extends Error {
  constructor(status, detail) {
    super(detail);
    this.status = status;
  }
}

/** Le service de réservation : seule source du montant, du client et de l'état d'une réservation. */
export function bookingClient(baseUrl) {
  return {
    async find(reference, email) {
      const url = `${baseUrl}/api/booking/bookings/${encodeURIComponent(reference)}?email=${encodeURIComponent(email)}`;
      let response;
      try {
        response = await fetch(url, { signal: AbortSignal.timeout(5000) });
      } catch {
        throw new HttpError(503, "Service de réservation indisponible");
      }
      if (response.status === 404) return null;
      if (!response.ok) throw new HttpError(503, "Service de réservation indisponible");
      return response.json();
    },

    /** La réservation sans e-mail (route interne), pour la tâche de fond. */
    async get(reference) {
      const response = await call(`${baseUrl}/internal/bookings/${encodeURIComponent(reference)}`);
      if (response.status === 404) return null;
      if (!response.ok) throw new HttpError(503, "Service de réservation indisponible");
      return response.json();
    },

    /**
     * Confirme la réservation payée. {@code false} si elle ne peut plus l'être (annulée, ou délai dépassé
     * et places remises en vente) : le paiement doit alors être remboursé.
     */
    async confirm(reference) {
      const response = await call(`${baseUrl}/internal/bookings/${encodeURIComponent(reference)}/confirm`, { method: "POST" });
      if (response.status === 409 || response.status === 404) return false;
      if (!response.ok) throw new HttpError(503, "Service de réservation indisponible");
      return true;
    },
  };
}

async function call(url, init = {}) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(5000) });
  } catch {
    throw new HttpError(503, "Service de réservation indisponible");
  }
}

/** Envoi d'une notification sans attendre : un e-mail perdu ne doit jamais bloquer un paiement. */
export function notificationClient(baseUrl, log) {
  return {
    send(template, to, data) {
      if (!baseUrl) return;
      fetch(`${baseUrl}/notifications`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ template, to, data }),
        signal: AbortSignal.timeout(3000),
      })
        .then((response) => {
          if (!response.ok) log.warn({ status: response.status, template }, "Notification refusée");
        })
        .catch((error) => log.warn({ err: error, template }, "Notification non envoyée"));
    },
  };
}
