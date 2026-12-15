import type { Metadata } from "next";
import Link from "next/link";
import { CancelButton } from "@/components/CancelButton";
import { Countdown } from "@/components/Countdown";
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
  // Le paiement d'abord : au retour de Stripe, le service de paiement vérifie la session et confirme
  // la réservation. Lue ensuite, la réservation est donc déjà à jour.
  const paymentResult = email ? await getPayment(reference, email) : null;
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
  // Le billet (QR code) n'existe qu'une fois la réservation payée et confirmée.
  const ticketResult = booking.status === "CONFIRMED" ? await getTicket(reference, email!) : null;
  // Le QR code vient de la fonction Knative : affiché en image, il ne peut rien exécuter dans la page.
  const ticket = ticketResult?.ok ? ticketResult.value : null;
  const payment = paymentResult?.ok ? paymentResult.value : null;
  const paid = payment?.status === "PAID";
  const refunded = payment?.status === "REFUNDED";
  const cancelled = booking.status === "CANCELLED";
  // Délai écoulé : les places repartent en vente (la réservation passe en EXPIRED quelques secondes après).
  const timeUp = booking.status === "PENDING" && (!booking.expiresAt || new Date(booking.expiresAt) <= new Date());
  const expired = booking.status === "EXPIRED" || timeUp;
  const holding = booking.status === "PENDING" && !timeUp;
  const paying = payment?.status === "PENDING";
  const closed = cancelled || expired;
  const upcoming = new Date(performance.startsAt) > new Date();
  const image = eventImage(performance.eventSlug);

  return (
    <section className="book">
      {image && <div className="backdrop" style={{ backgroundImage: `url(${image})` }} aria-hidden="true" />}
      <header className="book-head">
        <p className="eyebrow">
          {cancelled ? "Réservation annulée"
            : expired ? "Délai de paiement dépassé"
            : booking.status === "CONFIRMED" ? "Réservation payée"
            : "Places bloquées"}
        </p>
        <h1>
          {cancelled ? "Réservation annulée"
            : expired ? "Places remises en vente"
            : booking.status === "CONFIRMED" && query.paiement === "retour" ? <>Merci, <em>{booking.customerName}</em></>
            : performance.eventTitle}
        </h1>
        {holding && (
          <div className="hold">
            <Countdown until={booking.expiresAt!} />
            <p><strong>Vos places sont bloquées pour vous.</strong></p>
            <p>
              Payez avant la fin du compte à rebours : passé ce délai, elles sont remises en vente et la réservation est perdue.
            </p>
          </div>
        )}
        {holding && confirmed && (
          <p className="book-where">Gardez votre référence : avec votre e-mail, elle permet de retrouver la réservation.</p>
        )}
        {expired && (
          <p className="book-where">
            {refunded
              ? "Votre paiement est arrivé après la fin du délai de 15 minutes : il a été remboursé automatiquement."
              : "La réservation n'a pas été payée dans les 15 minutes : les places sont retournées en vente."}{" "}
            <Link href={`/reserver/${performance.id}`}>Réserver à nouveau</Link>
          </p>
        )}
        {query.paiement === "retour" && booking.status === "CONFIRMED" && (
          <p className="notice notice-ok">Paiement reçu, merci ! Votre billet est ci-dessous et vous a été envoyé par e-mail.</p>
        )}
        {query.paiement === "retour" && holding && (paying || paid) && (
          <p className="notice">Stripe confirme votre paiement… <a href={`/reservations/${reference}?paiement=retour`}>Actualiser</a></p>
        )}
        {query.paiement === "abandon" && holding && <p className="notice">Paiement abandonné : rien n'a été débité, vous pouvez réessayer tant que le délai court.</p>}
        {query.remboursement === "echec" && (
          <p className="notice notice-error">La réservation est annulée, mais le remboursement n'a pas abouti. Réessayez ci-dessous.</p>
        )}
      </header>

      <article className={closed ? "pass pass-cancelled" : "pass"}>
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
              <dt>{paid ? "Total payé" : refunded ? "Total remboursé" : closed ? "Total" : "Total à payer"}</dt>
              <dd>{formatPrice(booking.totalCents)}</dd>
            </div>
          </dl>
        </div>
        <div className="pass-stub">
          {ticket && !closed && (
            <a href={ticket.checkUrl} className="pass-qr" title="QR code à présenter à l'entrée">
              <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(ticket.qrSvg)}`} alt={`QR code du billet ${booking.reference}`} />
            </a>
          )}
          <span>Référence</span>
          <strong>{booking.reference}</strong>
          <span>{booking.customerName}</span>
          {cancelled && <span className="pass-stamp">Annulée</span>}
          {expired && <span className="pass-stamp">Expirée</span>}
          {booking.status === "CONFIRMED" && <span className="pass-stamp pass-stamp-paid">Payée</span>}
        </div>
      </article>

      {ticket && !closed && (
        <p className="pay-note">
          Présentez ce QR code à l&apos;entrée, sur votre téléphone ou imprimé : il vaut pour les {ticket.seats} place{ticket.seats > 1 ? "s" : ""}.
        </p>
      )}
      {!ticket && booking.status === "CONFIRMED" && <p className="pay-note">Le billet n&apos;a pas pu être généré pour le moment.</p>}
      {holding && upcoming && payment?.online && !paid && (
        <PayButton reference={booking.reference} amountCents={booking.totalCents} />
      )}
      {holding && payment && !payment.online && (
        <p className="pay-note">Le paiement en ligne est indisponible pour le moment : réessayez dans un instant.</p>
      )}
      {cancelled && paid && <RefundButton reference={booking.reference} />}
      {!payment && <p className="pay-note">L'état du paiement n'a pas pu être chargé.</p>}

      <div className="book-actions">
        <Link href="/#programme" className="back">Retour au programme</Link>
        {!closed && upcoming && !(holding && paid) && <CancelButton reference={booking.reference} paid={paid} />}
      </div>
    </section>
  );
}
