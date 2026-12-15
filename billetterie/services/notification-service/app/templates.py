"""Les e-mails envoyés aux spectateurs : sujet, texte brut et HTML, en français."""

from dataclasses import dataclass
from datetime import datetime
from html import escape
from zoneinfo import ZoneInfo

PARIS = ZoneInfo("Europe/Paris")
DAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]
MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août",
          "septembre", "octobre", "novembre", "décembre"]


@dataclass(frozen=True)
class Mail:
    subject: str
    text: str
    html: str


def when(iso: str) -> str:
    date = datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(PARIS)
    return f"{DAYS[date.weekday()]} {date.day} {MONTHS[date.month - 1]} {date.year} à {date.hour} h {date.minute:02d}"


def euros(cents: int) -> str:
    whole, rest = divmod(int(cents), 100)
    amount = f"{whole:,}".replace(",", " ")
    return f"{amount} €" if rest == 0 else f"{amount},{rest:02d} €"


def _html(title: str, paragraphs: list[str], rows: list[tuple[str, str]], link: str, button: str) -> str:
    body = "".join(f'<p style="margin:0 0 14px">{escape(p)}</p>' for p in paragraphs)
    table = "".join(
        f'<tr><td style="padding:4px 0;color:#5b4a63">{escape(k)}</td>'
        f'<td style="padding:4px 0;text-align:right;font-weight:600">{escape(v)}</td></tr>'
        for k, v in rows
    )
    return f"""<!doctype html>
<html lang="fr"><body style="margin:0;background:#120e1c;padding:32px 12px;font-family:Helvetica,Arial,sans-serif">
<div style="max-width:560px;margin:0 auto;background:#f5ede0;border-radius:16px;overflow:hidden;color:#2b0f33">
<div style="background:#e8bd74;padding:18px 28px;font:italic 26px Georgia,serif">Souche.</div>
<div style="padding:28px">
<h1 style="margin:0 0 18px;font:400 28px/1.15 Georgia,serif">{escape(title)}</h1>
{body}
<table style="width:100%;border-collapse:collapse;margin:8px 0 22px;border-top:1px solid #d9cbb6">{table}</table>
<a href="{escape(link)}" style="display:inline-block;background:#2b0f33;color:#f5ede0;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:600">{escape(button)}</a>
</div></div>
<p style="max-width:560px;margin:16px auto 0;color:#8a7f95;font-size:12px;text-align:center">Billetterie de démonstration : spectacles fictifs, paiements en mode test.</p>
</body></html>"""


def _text(title: str, paragraphs: list[str], rows: list[tuple[str, str]], link: str) -> str:
    lines = [title, "", *paragraphs, "", *(f"{k} : {v}" for k, v in rows), "", link]
    return "\n".join(lines) + "\n"


def render(template: str, data: dict, site_url: str) -> Mail:
    reference = data["reference"]
    link = f"{site_url}/reservations/{reference}"
    name = data.get("customerName", "")
    show = f"{data['eventTitle']}, {when(data['startsAt'])}"
    place = f"{data['venue']}, {data['city']}"
    base = [("Référence", reference), ("Spectacle", data["eventTitle"]), ("Date", when(data["startsAt"])), ("Lieu", place)]

    if template == "booking-confirmed":
        tickets = [(f"{t['quantity']} × {t['tier']}", euros(t["quantity"] * t["unitPriceCents"])) for t in data.get("tickets", [])]
        rows = base + tickets + [("Total", euros(data["totalCents"]))]
        title = f"Vos places pour {data['eventTitle']}"
        paragraphs = [f"Bonjour {name},", "Nous avons bien reçu votre paiement : vos places sont confirmées.",
                      "Votre billet (QR code) est sur votre réservation : présentez-le à l'entrée."]
        button = "Voir mon billet"
    elif template == "booking-cancelled":
        rows = base
        title = "Réservation annulée"
        paragraphs = [f"Bonjour {name},", f"Votre réservation pour {show} est annulée et les places sont remises en vente."]
        button = "Voir ma réservation"
    elif template == "payment-succeeded":
        rows = base + [("Montant payé", euros(data["amountCents"]))]
        title = "Paiement reçu"
        paragraphs = [f"Bonjour {name},", f"Nous avons bien reçu votre paiement pour {show}. À bientôt dans la salle !"]
        button = "Voir ma réservation"
    elif template == "payment-refunded":
        rows = base + [("Montant remboursé", euros(data["amountCents"]))]
        title = "Remboursement effectué"
        paragraphs = [f"Bonjour {name},", "Votre paiement a été remboursé. Selon votre banque, il apparaît sous quelques jours."]
        button = "Voir ma réservation"
    else:
        raise ValueError(f"Modèle inconnu : {template}")

    return Mail(subject=title, text=_text(title, paragraphs, rows, link),
                html=_html(title, paragraphs, rows, link, button))
