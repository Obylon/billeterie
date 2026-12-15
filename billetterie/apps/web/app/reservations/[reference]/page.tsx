import type { Metadata } from "next";
import Link from "next/link";
import { CancelButton } from "@/components/CancelButton";
import { LookupForm } from "@/components/LookupForm";
import { findBooking, rememberedEmail } from "@/lib/booking";
import { formatLongDate, formatPrice, formatTime } from "@/lib/format";
import { eventImage } from "@/lib/images";

export const metadata: Metadata = { title: "Ma réservation", robots: { index: false } };

export default async function BookingPage({ params, searchParams }: PageProps<"/reservations/[reference]">) {
  const reference = (await params).reference.toUpperCase();
  const confirmed = (await searchParams).confirmee === "1";
  const email = await rememberedEmail(reference);
  const result = email ? await findBooking(reference, email) : null;

  if (!result?.ok) {
    return (
      <section className="book">
        <header className="book-head">
          <p className="eyebrow">Mes billets</p>
          <h1>Réservation <em>{reference}</em></h1>
          <p className="book-where">
            {result ? result.message : "Indiquez l'adresse e-mail utilisée pour réserver."}
          </p>
        </header>
        <LookupForm reference={reference} />
      </section>
    );
  }

  const booking = result.value;
  const { performance } = booking;
  const cancelled = booking.status === "CANCELLED";
  const upcoming = new Date(performance.startsAt) > new Date();
  const image = eventImage(performance.eventSlug);

  return (
    <section className="book">
      {image && <div className="backdrop" style={{ backgroundImage: `url(${image})` }} aria-hidden="true" />}
      <header className="book-head">
        <p className="eyebrow">{cancelled ? "Réservation annulée" : confirmed ? "Places réservées" : "Ma réservation"}</p>
        <h1>
          {cancelled ? "Réservation annulée" : confirmed ? <>Merci, <em>{booking.customerName}</em></> : performance.eventTitle}
        </h1>
        {confirmed && !cancelled && (
          <p className="book-where">Gardez votre référence : avec votre e-mail, elle permet de retrouver ou d'annuler la réservation.</p>
        )}
      </header>

      <article className={cancelled ? "pass pass-cancelled" : "pass"}>
        {image && <div className="pass-media" style={{ backgroundImage: `url(${image})` }} aria-hidden="true" />}
        <div className="pass-body">
          <Link href={`/evenements/${performance.eventSlug}`} className="pass-title">{performance.eventTitle}</Link>
          <p className="pass-when">
            {formatLongDate(performance.startsAt)} à {formatTime(performance.startsAt)}
          </p>
          <p className="pass-where">{performance.venue}, {performance.city}</p>
          <dl className="pass-lines">
            {booking.tickets.map(({ tier, quantity, unitPriceCents }) => (
              <div key={tier}>
                <dt>{quantity} × {tier}</dt>
                <dd>{formatPrice(quantity * unitPriceCents)}</dd>
              </div>
            ))}
            <div className="pass-total">
              <dt>Total à régler à la salle</dt>
              <dd>{formatPrice(booking.totalCents)}</dd>
            </div>
          </dl>
        </div>
        <div className="pass-stub">
          <span>Référence</span>
          <strong>{booking.reference}</strong>
          <span>{booking.customerName}</span>
          {cancelled && <span className="pass-stamp">Annulée</span>}
        </div>
      </article>

      <div className="book-actions">
        <Link href="/#programme" className="back">Retour au programme</Link>
        {!cancelled && upcoming && <CancelButton reference={booking.reference} />}
      </div>
    </section>
  );
}
