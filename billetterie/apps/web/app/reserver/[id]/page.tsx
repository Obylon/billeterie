import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { BookingForm } from "@/components/BookingForm";
import { LiveSeats } from "@/components/LiveSeats";
import { getAvailability, getPerformance, MAX_TICKETS } from "@/lib/booking";
import { formatLongDate, formatTime } from "@/lib/format";
import { eventImage } from "@/lib/images";

const loadPerformance = cache(async (id: string) => {
  const result = await getPerformance(id);
  if (result.ok) return result.value;
  if (result.status === 400 || result.status === 404) return null;
  throw new Error(result.message);
});

export async function generateMetadata({ params }: PageProps<"/reserver/[id]">): Promise<Metadata> {
  const performance = await loadPerformance((await params).id);
  return performance ? { title: `Réserver : ${performance.eventTitle}` } : {};
}

export default async function BookPage({ params }: PageProps<"/reserver/[id]">) {
  const { id } = await params;
  const performance = await loadPerformance(id);
  if (!performance) notFound();

  const availability = await getAvailability(id);
  const seats = availability.ok ? { remaining: availability.value.remaining, held: availability.value.held } : null;
  const remaining = seats?.remaining ?? null;
  const started = new Date(performance.startsAt) <= new Date();
  const image = eventImage(performance.eventSlug);

  return (
    <section className="book">
      {image && <div className="backdrop" style={{ backgroundImage: `url(${image})` }} aria-hidden="true" />}
      <Link href={`/evenements/${performance.eventSlug}`} className="back">Retour au spectacle</Link>
      <header className="book-head">
        <p className="eyebrow">Réservation</p>
        <h1>{performance.eventTitle}</h1>
        <p className="book-when">
          {formatLongDate(performance.startsAt)} à {formatTime(performance.startsAt)}
        </p>
        <p className="book-where">
          {performance.venue.name}, {performance.venue.address}, {performance.venue.city}
        </p>
        {!started && <LiveSeats performanceId={performance.id} initial={seats} />}
      </header>

      {started ? (
        <p className="empty">Cette représentation a déjà commencé : elle n'est plus en vente.</p>
      ) : remaining === 0 ? (
        <div className="empty">
          <p>Il n'y a plus de place pour cette date.</p>
          {seats && seats.held > 0 && (
            <p className="pay-note">
              Des places sont en cours de paiement : si elles ne sont pas payées dans les 15 minutes, elles reviennent
              en vente. Gardez cette page ouverte, elle se met à jour toute seule.
            </p>
          )}
          <Link href={`/evenements/${performance.eventSlug}`} className="button">Voir les autres dates</Link>
        </div>
      ) : (
        <BookingForm
          performanceId={performance.id}
          prices={performance.prices}
          max={Math.min(MAX_TICKETS, remaining ?? MAX_TICKETS)}
        />
      )}
    </section>
  );
}
