import email
import email.policy
import socket

import pytest
from aiosmtpd.controller import Controller
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import app, settings
from app.templates import euros, when

BOOKING = {
    "reference": "ABCD2345",
    "customerName": "Camille Martin",
    "eventTitle": "Tout va très bien",
    "startsAt": "2026-12-21T20:00:00Z",
    "venue": "Le Petit Rideau",
    "city": "Marseille",
    "tickets": [
        {"tier": "Tarif plein", "quantity": 2, "unitPriceCents": 2900},
        {"tier": "Tarif réduit", "quantity": 1, "unitPriceCents": 1900},
    ],
    "totalCents": 7700,
}


class Inbox:
    def __init__(self):
        self.messages = []

    async def handle_DATA(self, server, session, envelope):
        self.messages.append(email.message_from_bytes(envelope.content, policy=email.policy.default))
        return "250 OK"


@pytest.fixture
def inbox():
    box = Inbox()
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    controller = Controller(box, hostname="127.0.0.1", port=port)
    controller.start()
    app.dependency_overrides[settings] = lambda: Settings(
        smtp_host="127.0.0.1", smtp_port=port, site_url="http://site.test", attempts=1
    )
    yield box
    controller.stop()
    app.dependency_overrides.clear()


@pytest.fixture
def client():
    return TestClient(app)


def body(message, kind):
    return message.get_body(preferencelist=(kind,)).get_content()


def test_booking_confirmed(inbox, client):
    response = client.post("/notifications", json={"template": "booking-confirmed", "to": "camille@example.com", "data": BOOKING})
    assert response.status_code == 202
    [message] = inbox.messages
    assert message["To"] == "camille@example.com"
    assert message["Subject"] == "Vos places pour Tout va très bien"
    text = body(message, "plain")
    assert "Référence : ABCD2345" in text
    assert "2 × Tarif plein : 58 €" in text
    assert "Total : 77 €" in text
    assert "lundi 21 décembre 2026 à 21 h 00" in text
    assert "http://site.test/reservations/ABCD2345" in text
    assert "Camille Martin" in body(message, "html")


@pytest.mark.parametrize(
    ("template", "subject", "extra"),
    [
        ("booking-cancelled", "Réservation annulée", {}),
        ("payment-succeeded", "Paiement reçu", {"amountCents": 7700}),
        ("payment-refunded", "Remboursement effectué", {"amountCents": 7750}),
    ],
)
def test_other_templates(inbox, client, template, subject, extra):
    data = {k: v for k, v in BOOKING.items() if k not in ("tickets", "totalCents")} | extra
    assert client.post("/notifications", json={"template": template, "to": "c@example.com", "data": data}).status_code == 202
    [message] = inbox.messages
    assert message["Subject"] == subject
    if extra:
        assert euros(extra["amountCents"]) in body(message, "plain")


def test_html_escapes_customer_input(inbox, client):
    data = BOOKING | {"customerName": "<script>alert(1)</script>"}
    client.post("/notifications", json={"template": "booking-confirmed", "to": "c@example.com", "data": data})
    assert "<script>" not in body(inbox.messages[0], "html")


def test_rejects_bad_requests(inbox, client):
    assert client.post("/notifications", json={"template": "inconnu", "to": "c@example.com", "data": BOOKING}).status_code == 422
    assert client.post("/notifications", json={"template": "booking-confirmed", "to": "pas-un-email", "data": BOOKING}).status_code == 422
    missing = client.post("/notifications", json={"template": "payment-succeeded", "to": "c@example.com", "data": BOOKING})
    assert missing.status_code == 422
    assert inbox.messages == []


def test_smtp_down_does_not_fail_the_caller(client):
    app.dependency_overrides[settings] = lambda: Settings(smtp_host="127.0.0.1", smtp_port=1, attempts=1)
    try:
        response = client.post("/notifications", json={"template": "booking-cancelled", "to": "c@example.com", "data": BOOKING})
        assert response.status_code == 202
        assert client.get("/health/ready").status_code == 503
    finally:
        app.dependency_overrides.clear()


def test_health(inbox, client):
    assert client.get("/health/live").status_code == 200
    assert client.get("/health/ready").status_code == 200


def test_formats():
    assert euros(7700) == "77 €"
    assert euros(1950) == "19,50 €"
    assert euros(123400) == "1 234 €"
    assert when("2026-07-14T19:30:00Z") == "mardi 14 juillet 2026 à 21 h 30"


def test_metrics(inbox, client):
    client.post("/notifications", json={"template": "booking-confirmed", "to": "c@example.com", "data": BOOKING})
    page = client.get("/metrics")
    assert page.status_code == 200
    assert 'billetterie_emails_total{application="notification-service",outcome="sent",template="booking-confirmed"}' in page.text
    assert 'uri="/notifications"' in page.text
    assert "process_resident_memory_bytes" in page.text
