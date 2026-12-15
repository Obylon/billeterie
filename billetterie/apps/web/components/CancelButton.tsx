"use client";

import { useActionState } from "react";
import { cancel } from "@/app/reservations/actions";

export function CancelButton({ reference }: { reference: string }) {
  const [state, action, pending] = useActionState(cancel.bind(null, reference), {});
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (!confirm("Annuler cette réservation ? Les places seront remises en vente.")) event.preventDefault();
      }}
      className="cancel"
    >
      {state.error && <p className="form-error" role="alert">{state.error}</p>}
      <button type="submit" className="link-button" disabled={pending}>
        {pending ? "Annulation…" : "Annuler la réservation"}
      </button>
    </form>
  );
}
