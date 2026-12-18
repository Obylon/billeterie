# Service de notifications (Python) : envoie les e-mails des réservations et des paiements à Mailpit.

module "app" {
  source = "../modules/app"

  name              = "notification-service"
  namespace         = var.namespace
  image             = var.image
  image_pull_secret = var.image_pull_secret
  replicas          = var.replicas
  port              = 8084
  metrics_path      = "/metrics"
  run_as_user       = 10001

  env = {
    SMTP_HOST = var.smtp_host
    SMTP_PORT = tostring(var.smtp_port)
    MAIL_FROM = var.mail_from
    # Les liens des e-mails mènent à cette adresse.
    SITE_URL = var.site_url
  }

  health = {
    liveness  = "/health/live"
    readiness = "/health/ready"
  }

  resources = {
    cpu_request    = "50m"
    memory_request = "64Mi"
    memory_limit   = "128Mi"
  }

  # Seuls les services qui envoient des e-mails le joignent.
  allowed_from = ["booking-service", "payment-service"]
}
