"use server";

import { redirect } from "next/navigation";
import { cancelBooking, findBooking, rememberBooking, rememberedEmail } from "@/lib/booking";

export type LookupState = { error?: string };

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

export async function cancel(reference: string, _: LookupState): Promise<LookupState> {
  const email = await rememberedEmail(reference);
  if (!email) redirect(`/reservations?reference=${encodeURIComponent(reference)}`);

  const result = await cancelBooking(reference, email);
  if (!result.ok) return { error: result.message };
  redirect(`/reservations/${reference}`);
}
