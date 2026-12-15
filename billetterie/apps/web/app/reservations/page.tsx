import type { Metadata } from "next";
import { LookupForm } from "@/components/LookupForm";

export const metadata: Metadata = { title: "Mes billets" };

export default async function LookupPage({ searchParams }: PageProps<"/reservations">) {
  const { reference } = await searchParams;
  return (
    <section className="book">
      <header className="book-head">
        <p className="eyebrow">Mes billets</p>
        <h1>Retrouver une <em>réservation</em></h1>
        <p className="book-where">La référence figure sur la confirmation de réservation.</p>
      </header>
      <LookupForm reference={typeof reference === "string" ? reference : ""} />
    </section>
  );
}
