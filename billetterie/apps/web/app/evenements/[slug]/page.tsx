import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { EventTicket } from "@/components/EventTicket";
import { LiveSeats } from "@/components/LiveSeats";
import { getEvent } from "@/lib/api";
import { CATEGORIES } from "@/lib/categories";
import { dateParts, formatDuration, formatPrice, formatTime } from "@/lib/format";
import { eventImage } from "@/lib/images";

const loadEvent = cache(getEvent);

export async function generateMetadata({ params }: PageProps<"/evenements/[slug]">): Promise<Metadata> {
  const event = await loadEvent((await params).slug);
  return event ? { title: event.title, description: event.description } : {};
}

export default async function EventPage({ params }: PageProps<"/evenements/[slug]">) {
  const event = await loadEvent((await params).slug);
  if (!event) notFound();

  const next = event.performances[0];
  const prices = event.performances.flatMap(({ prices }) => prices.map(({ amountCents }) => amountCents));

  const image = eventImage(event.slug);

  return (
    <article className="detail">
      {image && <div className="backdrop" style={{ backgroundImage: `url(${image})` }} aria-hidden="true" />}
      <EventTicket
        ticket={{
          slug: event.slug,
          title: event.title,
          performer: event.performer,
          category: event.category,
          date: next?.startsAt,
          venue: next?.venue.name,
          city: next?.venue.city,
          priceFromCents: prices.length ? Math.min(...prices) : null,
        }}
      />
      <div className="detail-copy">
        <Link href="/#programme" className="back">Retour au programme</Link>
        <h1>{event.title}</h1>
        <p className="detail-performer">{event.performer}</p>
        <p className="detail-description">{event.description}</p>
        <p>{CATEGORIES[event.category].label}, {formatDuration(event.durationMinutes)}</p>

        <h2>Dates et tarifs</h2>
        {event.performances.length === 0 ? (
          <p>Ce spectacle n'a plus de date à venir.</p>
        ) : (
          <>
            <ul className="dates">
              {event.performances.map(({ id, startsAt, venue, prices }) => {
                const { day, month, weekday } = dateParts(startsAt);
                return (
                  <li key={id}>
                    <p className="dates-when">
                      <strong>{weekday} {day} {month}</strong>
                      <span>{formatTime(startsAt)}</span>
                      <LiveSeats performanceId={id} />
                    </p>
                    <p className="dates-where">
                      <span>{venue.name}</span>
                      <span>{venue.address}, {venue.city}</span>
                    </p>
                    <dl>
                      {prices.map(({ name, amountCents }) => (
                        <div key={name}><dt>{name}</dt><dd>{formatPrice(amountCents)}</dd></div>
                      ))}
                    </dl>
                    <Link href={`/reserver/${id}`} className="dates-book">Réserver</Link>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </article>
  );
}
