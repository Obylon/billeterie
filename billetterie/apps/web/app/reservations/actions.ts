"use server";

import { redirect } from "next/navigation";
import {
  type Checkout,
  cancelBooking,
  findBooking,
  getPayment,
  refundPayment,
  rememberBooking,
  rememberedEmail,
  startCheckout,
} from "@/lib/booking";

export type LookupState = { error?: string };
export type PayState = { error?: string; checkout?: Checkout };

export async function lookup(_: LookupState, form: FormData): Promise<LookupState> {
  const reference = String(form.get("reference") ?? "").trim().toUpperCase();
  const email = String(form.get("email") ?? "").trim();
  if (!reference || !email) return { error: "Indiquez la référence et l'adresse e-mail de la réservation." };

  const result = await findBooking(reference, email);
  if (!result.ok) {
    return { error: result.status === 404 ? "Aucune réservation ne correspond à cette référence et cet e-mail." : result.message };
  }
  await rememberBooking(reference, email);
  redirect(`/reservations/${reference}`);
}

async function emailFor(reference: string) {
  const email = await rememberedEmail(reference);
  if (!email) redirect(`/reservations?reference=${encodeURIComponent(reference)}`);
  return email;
}

/** Annule la réservation, puis rembourse le paiement s'il y en a un. */
export async function cancel(reference: string, _: LookupState): Promise<LookupState> {
  const email = await emailFor(reference);
  const result = await cancelBooking(reference, email);
  if (!result.ok) return { error: result.message };

  const payment = await getPayment(reference, email);
  if (payment.ok && payment.value.status === "PAID") {
    const refunded = await refundPayment(reference, email);
    if (!refunded.ok) redirect(`/reservations/${reference}?remboursement=echec`);
  }
  redirect(`/reservations/${reference}`);
}

/** Rembourse une réservation déjà annulée, si le remboursement n'a pas pu se faire à l'annulation. */
export async function refund(reference: string, _: LookupState): Promise<LookupState> {
  const result = await refundPayment(reference, await emailFor(reference));
  if (!result.ok) return { error: result.message };
  redirect(`/reservations/${reference}`);
}

/** Ouvre une session Stripe Checkout, affichée ensuite dans la page : le client ne quitte pas le site. */
export async function pay(reference: string, _: PayState): Promise<PayState> {
  const result = await startCheckout(reference, await emailFor(reference));
  if (!result.ok) return { error: result.message };
  return { checkout: result.value };
}
