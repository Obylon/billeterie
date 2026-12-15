import logging
import smtplib
import time
from email.message import EmailMessage

from .config import Settings
from .templates import Mail

log = logging.getLogger("notification")


def send(settings: Settings, to: str, mail: Mail) -> bool:
    """Envoie l'e-mail, avec quelques nouvelles tentatives si le serveur SMTP ne répond pas."""
    message = EmailMessage()
    message["From"] = settings.mail_from
    message["To"] = to
    message["Subject"] = mail.subject
    message.set_content(mail.text)
    message.add_alternative(mail.html, subtype="html")

    for attempt in range(1, settings.attempts + 1):
        try:
            with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as smtp:
                if settings.smtp_user:
                    smtp.starttls()
                    smtp.login(settings.smtp_user, settings.smtp_password)
                smtp.send_message(message)
            log.info("E-mail envoyé : %s", mail.subject)
            return True
        except (OSError, smtplib.SMTPException) as error:
            log.warning("Envoi échoué (essai %d/%d) : %s", attempt, settings.attempts, error)
            if attempt < settings.attempts:
                time.sleep(2 ** (attempt - 1))
    log.error("E-mail abandonné : %s", mail.subject)
    return False
