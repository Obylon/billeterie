"use client";

import { useActionState } from "react";
import { cancel } from "@/app/reservations/actions";

export function CancelButton({ reference, paid }: { reference: string; paid: boolean }) {
  const [state, action, pending] = useActionState(cancel.bind(null, reference), {});
  const question = paid
    ? "Annuler cette réservation ? Les places seront remises en vente et le paiement remboursé."
    : "Annuler cette réservation ? Les places seront remises en vente.";
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (!confirm(question)) event.preventDefault();
      }}
      className="cancel"
    >
      {state.error && <p className="form-error" role="alert">{state.error}</p>}
      <button type="submit" className="link-button" disabled={pending}>
        {pending ? "Annulation…" : paid ? "Annuler et être remboursé" : "Annuler la réservation"}
      </button>
    </form>
  );
}
