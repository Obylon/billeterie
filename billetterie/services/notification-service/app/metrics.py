"""Métriques Prometheus sur GET /metrics : processus Python, requêtes HTTP et e-mails envoyés."""

import time

from prometheus_client import CONTENT_TYPE_LATEST, Counter, Histogram, generate_latest
from starlette.requests import Request
from starlette.responses import Response

APPLICATION = "notification-service"

# Même nom et mêmes étiquettes que les services Spring : un seul tableau de bord pour tous les services.
REQUESTS = Histogram(
    "http_server_requests_seconds",
    "Durée des requêtes HTTP",
    ["application", "method", "uri", "status", "outcome"],
    buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30),
)
EMAILS = Counter("billetterie_emails", "E-mails par modèle, envoyés ou abandonnés", ["application", "template", "outcome"])
# Chaque compteur existe à 0 dès le démarrage : sinon Prometheus le découvre déjà à 1 et increase()
# ne compte pas ce premier e-mail.
for _template in ("booking-confirmed", "booking-cancelled", "payment-succeeded", "payment-refunded"):
    for _outcome in ("sent", "failed"):
        EMAILS.labels(APPLICATION, _template, _outcome)


def outcome(status: int) -> str:
    if status >= 500:
        return "SERVER_ERROR"
    if status >= 400:
        return "CLIENT_ERROR"
    return "REDIRECTION" if status >= 300 else "SUCCESS"


async def record_requests(request: Request, call_next):
    """Mesure chaque requête ; uri est la route déclarée, jamais l'adresse réelle (pas d'explosion d'étiquettes)."""
    start = time.perf_counter()
    response = await call_next(request)
    route = request.scope.get("route")
    uri = getattr(route, "path", "UNKNOWN")
    if not (uri.startswith("/health") or uri == "/metrics"):
        REQUESTS.labels(APPLICATION, request.method, uri, str(response.status_code), outcome(response.status_code)).observe(
            time.perf_counter() - start
        )
    return response


def email_sent(template: str, sent: bool) -> None:
    EMAILS.labels(APPLICATION, template, "sent" if sent else "failed").inc()


def expose() -> Response:
    return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)
