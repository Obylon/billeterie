"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { loadStripe } from "@stripe/stripe-js";
import { EmbeddedCheckout, EmbeddedCheckoutProvider } from "@stripe/react-stripe-js";
import type { Checkout } from "@/lib/booking";

/**
 * Le formulaire de paiement Stripe, dans la page du site. La carte se saisit dans le cadre de Stripe :
 * elle ne passe jamais par nos serveurs. Une fois payé, la page se recharge et affiche le billet.
 */
export function StripeCheckout({ reference, checkout }: { reference: string; checkout: Checkout }) {
  const router = useRouter();
  const [done, setDone] = useState(false);
  const stripe = useMemo(() => loadStripe(checkout.publishableKey), [checkout.publishableKey]);
  const options = useMemo(
    () => ({
      clientSecret: checkout.clientSecret,
      onComplete: () => {
        setDone(true);
        // Le service de paiement vérifie la session auprès de Stripe, puis confirme la réservation.
        router.replace(`/reservations/${reference}?paiement=retour`, { scroll: false });
      },
    }),
    [checkout.clientSecret, reference, router],
  );

  return (
    <div className="checkout">
      {done && <p className="checkout-done" role="status">Paiement reçu : votre billet arrive…</p>}
      <EmbeddedCheckoutProvider stripe={stripe} options={options}>
        <EmbeddedCheckout className="checkout-frame" />
      </EmbeddedCheckoutProvider>
    </div>
  );
}
