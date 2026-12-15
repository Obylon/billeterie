import type { Metadata } from "next";
import { checkTicket } from "@/lib/booking";
import { formatLongDate, formatPrice, formatTime } from "@/lib/format";

export const metadata: Metadata = { title: "Contrôle du billet", robots: { index: false } };

/** La page qui s'ouvre en scannant le QR code d'un billet : le contrôleur voit tout de suite s'il est valide. */
export default async function CheckPage({ params }: PageProps<"/controle/[token]">) {
  const result = await checkTicket((await params).token);

  if (!result.ok) {
    return (
      <section className="check check-unknown">
        <p className="check-verdict">Vérification impossible</p>
        <p>{result.message}</p>
      </section>
    );
  }

  const check = result.value;
  if (!check.valid) {
    return (
      <section className="check check-invalid">
        <p className="check-icon" aria-hidden="true">✕</p>
        <p className="check-verdict">Billet refusé</p>
        <p className="check-reason">{check.reason}</p>
      </section>
    );
  }

  const paid = check.paymentStatus === "PAID";
  return (
    <section className="check check-valid">
      <p className="check-icon" aria-hidden="true">✓</p>
      <p className="check-verdict">Billet valide</p>
      <h1>{check.eventTitle}</h1>
      <dl className="check-details">
        <div><dt>Titulaire</dt><dd>{check.customerName}</dd></div>
        <div><dt>Places</dt><dd>{check.seats}</dd></div>
        <div><dt>Date</dt><dd>{formatLongDate(check.startsAt)} à {formatTime(check.startsAt)}</dd></div>
        <div><dt>Lieu</dt><dd>{check.venue}, {check.city}</dd></div>
        <div><dt>Référence</dt><dd>{check.reference}</dd></div>
        <div className={paid ? "" : "check-due"}>
          <dt>Paiement</dt>
          <dd>{paid ? "Payé en ligne" : `À encaisser : ${formatPrice(check.totalCents)}`}</dd>
        </div>
      </dl>
    </section>
  );
}
