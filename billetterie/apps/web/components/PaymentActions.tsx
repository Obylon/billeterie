"use client";

import { useActionState } from "react";
import { pay, refund } from "@/app/reservations/actions";
import { formatPrice } from "@/lib/format";
import { StripeCheckout } from "./StripeCheckout";

export function PayButton({ reference, amountCents }: { reference: string; amountCents: number }) {
  const [state, action, pending] = useActionState(pay.bind(null, reference), {});
  if (state.checkout) {
    return (
      <div className="pay pay-open">
        <StripeCheckout reference={reference} checkout={state.checkout} />
        <p className="pay-note">
          Mode test : aucune somme n&apos;est débitée. Carte de test : <code>4242 4242 4242 4242</code>, date future, cryptogramme au choix.
        </p>
      </div>
    );
  }
  return (
    <form action={action} className="pay">
      <button type="submit" className="button" disabled={pending}>
        {pending ? "Préparation du paiement…" : `Payer ${formatPrice(amountCents)}`}
      </button>
      <p className="pay-note">
        Paiement sécurisé par Stripe, en mode test : aucune somme n'est débitée.
        Carte de test : <code>4242 4242 4242 4242</code>, date future, cryptogramme au choix.
      </p>
      {state.error && <p className="form-error" role="alert">{state.error}</p>}
    </form>
  );
}

export function RefundButton({ reference }: { reference: string }) {
  const [state, action, pending] = useActionState(refund.bind(null, reference), {});
  return (
    <form action={action} className="pay">
      <button type="submit" className="button" disabled={pending}>
        {pending ? "Remboursement…" : "Demander le remboursement"}
      </button>
      {state.error && <p className="form-error" role="alert">{state.error}</p>}
    </form>
  );
}
