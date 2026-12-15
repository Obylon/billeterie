"use client";

import { useActionState, useState } from "react";
import { book } from "@/app/reserver/actions";
import { formatPrice } from "@/lib/format";

type Props = {
  performanceId: string;
  prices: { name: string; amountCents: number }[];
  max: number;
};

export function BookingForm({ performanceId, prices, max }: Props) {
  const [state, action, pending] = useActionState(book, {});
  const [quantities, setQuantities] = useState<Record<string, number>>({});

  const count = Object.values(quantities).reduce((sum, n) => sum + n, 0);
  const total = prices.reduce((sum, { name, amountCents }) => sum + (quantities[name] ?? 0) * amountCents, 0);
  const change = (tier: string, delta: number) =>
    setQuantities((current) => ({ ...current, [tier]: Math.max(0, (current[tier] ?? 0) + delta) }));

  return (
    <form action={action} className="booking">
      <input type="hidden" name="performanceId" value={performanceId} />

      <fieldset className="tiers">
        <legend>Billets</legend>
        {prices.map(({ name, amountCents }) => {
          const quantity = quantities[name] ?? 0;
          return (
            <div key={name} className="tier">
              <p>
                <strong>{name}</strong>
                <span>{formatPrice(amountCents)}</span>
              </p>
              <div className="stepper">
                <button type="button" onClick={() => change(name, -1)} disabled={quantity === 0} aria-label={`Un billet ${name} de moins`}>−</button>
                <output aria-live="polite">{quantity}</output>
                <button type="button" onClick={() => change(name, 1)} disabled={count >= max} aria-label={`Un billet ${name} de plus`}>+</button>
              </div>
              <input type="hidden" name={`billets:${name}`} value={quantity} />
            </div>
          );
        })}
        <p className="tiers-note">{max} billets au maximum pour cette réservation.</p>
      </fieldset>

      <fieldset className="fields contact">
        <legend>Vos coordonnées</legend>
        <label>
          <span>Nom</span>
          <input name="name" autoComplete="name" required maxLength={100} />
        </label>
        <label>
          <span>E-mail</span>
          <input name="email" type="email" autoComplete="email" required maxLength={254} />
        </label>
        <label>
          <span>Téléphone</span>
          <input name="phone" type="tel" autoComplete="tel" required maxLength={30} placeholder="06 12 34 56 78" />
        </label>
      </fieldset>

      <p className="tiers-note">Vos places sont bloquées 15 minutes, le temps de payer en ligne avec Stripe. Sans paiement dans ce délai, elles sont remises en vente.</p>

      {state.error && <p className="form-error" role="alert">{state.error}</p>}

      <div className="booking-total">
        <p>
          <span>{count === 0 ? "Aucun billet" : `${count} billet${count > 1 ? "s" : ""}`}</span>
          <strong>{formatPrice(total)}</strong>
        </p>
        <button type="submit" className="button" disabled={pending || count === 0}>
          {pending ? "Réservation…" : "Réserver"}
        </button>
      </div>
    </form>
  );
}
