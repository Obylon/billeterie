import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    smtp_host: str = os.getenv("SMTP_HOST", "localhost")
    smtp_port: int = int(os.getenv("SMTP_PORT", "1025"))
    smtp_user: str = os.getenv("SMTP_USER", "")
    smtp_password: str = os.getenv("SMTP_PASSWORD", "")
    mail_from: str = os.getenv("MAIL_FROM", "Souche <billetterie@souche.local>")
    site_url: str = os.getenv("SITE_URL", "http://localhost:3000").rstrip("/")
    attempts: int = int(os.getenv("SMTP_ATTEMPTS", "3"))
