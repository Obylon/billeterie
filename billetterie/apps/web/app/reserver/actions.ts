"use server";

import { redirect } from "next/navigation";
import { createBooking, MAX_TICKETS, rememberBooking } from "@/lib/booking";

export type BookState = { error?: string };

export async function book(_: BookState, form: FormData): Promise<BookState> {
  const performanceId = String(form.get("performanceId") ?? "");
  const name = String(form.get("name") ?? "").trim();
  const email = String(form.get("email") ?? "").trim();
  const phone = String(form.get("phone") ?? "").trim();

  // Une entrée « billets:<tarif> » par tarif, avec la quantité choisie.
  const tickets = [...form.entries()]
    .filter(([key]) => key.startsWith("billets:"))
    .map(([key, value]) => ({ tier: key.slice("billets:".length), quantity: Number(value) }))
    .filter(({ quantity }) => Number.isInteger(quantity) && quantity > 0);

  const count = tickets.reduce((sum, { quantity }) => sum + quantity, 0);
  if (count === 0) return { error: "Choisissez au moins un billet." };
  if (count > MAX_TICKETS) return { error: `${MAX_TICKETS} billets au maximum par réservation.` };
  if (!name) return { error: "Indiquez votre nom." };
  if (!email.includes("@")) return { error: "Indiquez une adresse e-mail valide." };
  if (!/^\+?[0-9][0-9 .()-]{5,24}$/.test(phone)) return { error: "Indiquez un numéro de téléphone valide." };

  const result = await createBooking({ performanceId, tickets, customer: { name, email, phone } });
  if (!result.ok) return { error: result.message };

  await rememberBooking(result.value.reference, email);
  redirect(`/reservations/${result.value.reference}?confirmee=1`);
}
