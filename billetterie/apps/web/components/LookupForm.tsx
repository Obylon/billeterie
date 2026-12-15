"use client";

import { useActionState } from "react";
import { lookup } from "@/app/reservations/actions";

export function LookupForm({ reference = "" }: { reference?: string }) {
  const [state, action, pending] = useActionState(lookup, {});
  return (
    <form action={action} className="booking">
      <fieldset className="fields contact">
        <legend>Retrouver une réservation</legend>
        <label>
          <span>Référence</span>
          <input name="reference" defaultValue={reference} required maxLength={8} autoCapitalize="characters" placeholder="ex. 3H264A7F" />
        </label>
        <label>
          <span>E-mail utilisé pour réserver</span>
          <input name="email" type="email" autoComplete="email" required />
        </label>
      </fieldset>
      {state.error && <p className="form-error" role="alert">{state.error}</p>}
      <button type="submit" className="button" disabled={pending}>{pending ? "Recherche…" : "Afficher"}</button>
    </form>
  );
}
