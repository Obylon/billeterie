import type { Metadata } from "next";
import Link from "next/link";
import { CancelButton } from "@/components/CancelButton";
import { LookupForm } from "@/components/LookupForm";
import { PayButton, RefundButton } from "@/components/PaymentActions";
import { findBooking, getPayment, getTicket, rememberedEmail } from "@/lib/booking";
import { formatLongDate, formatPrice, formatTime } from "@/lib/format";
import { eventImage } from "@/lib/images";

export const metadata: Metadata = { title: "Ma réservation", robots: { index: false } };

export default async function BookingPage({ params, searchParams }: PageProps<"/reservations/[reference]">) {
  const reference = (await params).reference.toUpperCase();
  const query = await searchParams;
  const confirmed = query.confirmee === "1";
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
  // Au retour de Stripe, le service de paiement vérifie la session : l'état ci-dessous est à jour.
  const [paymentResult, ticketResult] = await Promise.all([
    getPayment(reference, email!),
    booking.status === "CONFIRMED" ? getTicket(reference, email!) : null,
  ]);
  // Le QR code vient de la fonction Knative : affiché en image, il ne peut rien exécuter dans la page.
  const ticket = ticketResult?.ok ? ticketResult.value : null;
  const payment = paymentResult.ok ? paymentResult.value : null;
  const paid = payment?.status === "PAID";
  const refunded = payment?.status === "REFUNDED";
  const cancelled = booking.status === "CANCELLED";
  const upcoming = new Date(performance.startsAt) > new Date();
  const image = eventImage(performance.eventSlug);

  return (
    <section className="book">
      {image && <div className="backdrop" style={{ backgroundImage: `url(${image})` }} aria-hidden="true" />}
      <header className="book-head">
        <p className="eyebrow">
          {cancelled ? "Réservation annulée" : paid ? "Réservation payée" : confirmed ? "Places réservées" : "Ma réservation"}
        </p>
        <h1>
          {cancelled ? "Réservation annulée" : confirmed ? <>Merci, <em>{booking.customerName}</em></> : performance.eventTitle}
        </h1>
        {confirmed && !cancelled && (
          <p className="book-where">Gardez votre référence : avec votre e-mail, elle permet de retrouver, payer ou annuler la réservation.</p>
        )}
        {query.paiement === "retour" && paid && <p className="notice notice-ok">Paiement reçu, merci ! Un reçu part par e-mail.</p>}
        {query.paiement === "retour" && payment?.status === "PENDING" && (
          <p className="notice">Stripe confirme votre paiement… <a href={`/reservations/${reference}?paiement=retour`}>Actualiser</a></p>
        )}
        {query.paiement === "abandon" && !paid && <p className="notice">Paiement abandonné : rien n'a été débité, vous pouvez réessayer.</p>}
        {query.remboursement === "echec" && (
          <p className="notice notice-error">La réservation est annulée, mais le remboursement n'a pas abouti. Réessayez ci-dessous.</p>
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
              <dt>{paid ? "Total payé" : refunded ? "Total remboursé" : "Total à régler"}</dt>
              <dd>{formatPrice(booking.totalCents)}</dd>
            </div>
          </dl>
        </div>
        <div className="pass-stub">
          {ticket && !cancelled && (
            <a href={ticket.checkUrl} className="pass-qr" title="QR code à présenter à l'entrée">
              <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(ticket.qrSvg)}`} alt={`QR code du billet ${booking.reference}`} />
            </a>
          )}
          <span>Référence</span>
          <strong>{booking.reference}</strong>
          <span>{booking.customerName}</span>
          {cancelled && <span className="pass-stamp">Annulée</span>}
          {!cancelled && paid && <span className="pass-stamp pass-stamp-paid">Payée</span>}
        </div>
      </article>

      {ticket && !cancelled && (
        <p className="pay-note">
          Présentez ce QR code à l&apos;entrée, sur votre téléphone ou imprimé : il vaut pour les {ticket.seats} place{ticket.seats > 1 ? "s" : ""}.
          {!paid && " Le règlement se fera à la salle si vous ne payez pas en ligne."}
        </p>
      )}
      {!ticket && !cancelled && ticketResult && <p className="pay-note">Le billet n&apos;a pas pu être généré pour le moment.</p>}
      {!cancelled && upcoming && payment?.online && (payment.status === "UNPAID" || payment.status === "PENDING") && (
        <PayButton reference={booking.reference} amountCents={booking.totalCents} />
      )}
      {!cancelled && !paid && payment && !payment.online && (
        <p className="pay-note">Paiement en ligne indisponible : le règlement se fait à la salle.</p>
      )}
      {cancelled && paid && <RefundButton reference={booking.reference} />}
      {!payment && <p className="pay-note">L'état du paiement n'a pas pu être chargé.</p>}

      <div className="book-actions">
        <Link href="/#programme" className="back">Retour au programme</Link>
        {!cancelled && upcoming && <CancelButton reference={booking.reference} paid={paid} />}
      </div>
    </section>
  );
}
