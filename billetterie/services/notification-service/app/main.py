"""Service de notifications : reçoit un événement des autres services et envoie l'e-mail correspondant."""

import logging
import smtplib
from typing import Annotated, Literal

from fastapi import BackgroundTasks, Depends, FastAPI, Response, status
from pydantic import BaseModel, Field

from . import mailer, metrics
from .config import Settings
from .templates import render

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")

Template = Literal["booking-confirmed", "booking-cancelled", "payment-succeeded", "payment-refunded"]


class Notification(BaseModel):
    template: Template
    to: str = Field(pattern=r"^[^@\s]+@[^@\s]+$", max_length=254)
    data: dict


def settings() -> Settings:
    return Settings()


app = FastAPI(title="notification-service", docs_url="/docs", redoc_url=None)
app.middleware("http")(metrics.record_requests)


def deliver(config: Settings, to: str, mail, template: str) -> None:
    metrics.email_sent(template, mailer.send(config, to, mail))


@app.post("/notifications", status_code=status.HTTP_202_ACCEPTED)
def notify(notification: Notification, background: BackgroundTasks, config: Annotated[Settings, Depends(settings)]):
    """Accepte tout de suite et envoie l'e-mail après la réponse : l'appelant n'attend jamais le SMTP."""
    try:
        mail = render(notification.template, notification.data, config.site_url)
    except (KeyError, TypeError, ValueError) as error:
        return Response(
            status_code=422,
            media_type="application/problem+json",
            content=f'{{"title":"Unprocessable Content","status":422,"detail":"Données incomplètes : {error}"}}',
        )
    background.add_task(deliver, config, notification.to, mail, notification.template)
    return {"status": "accepted"}


@app.get("/health/live")
def live():
    return {"status": "UP"}


@app.get("/health/ready")
def ready(response: Response, config: Annotated[Settings, Depends(settings)]):
    try:
        with smtplib.SMTP(config.smtp_host, config.smtp_port, timeout=3) as smtp:
            smtp.noop()
        return {"status": "UP"}
    except (OSError, smtplib.SMTPException):
        response.status_code = 503
        return {"status": "DOWN", "smtp": f"{config.smtp_host}:{config.smtp_port}"}


@app.get("/metrics", include_in_schema=False)
def prometheus_metrics():
    return metrics.expose()
