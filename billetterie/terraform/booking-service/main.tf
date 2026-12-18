# Service de réservation (Spring Boot) : lit sa connexion dans le Secret du projet booking-db
# et interroge le catalogue pour les représentations, les tarifs et la jauge.

module "app" {
  source = "../modules/app"

  name              = "booking-service"
  namespace         = var.namespace
  image             = var.image
  image_pull_secret = var.image_pull_secret
  replicas          = var.replicas
  port              = 8082
  metrics_path      = "/actuator/prometheus"
  run_as_user       = 10001

  env = {
    CATALOG_URL         = var.catalog_url
    NOTIFICATION_URL    = var.notification_url
    BOOKING_MAX_TICKETS = tostring(var.max_tickets)
  }

  secret_env = {
    DB_URL      = { secret = var.db_secret, key = "DB_URL" }
    DB_USER     = { secret = var.db_secret, key = "DB_USER" }
    DB_PASSWORD = { secret = var.db_secret, key = "POSTGRES_PASSWORD" }
  }

  health = {
    liveness  = "/actuator/health/liveness"
    readiness = "/actuator/health/readiness"
  }

  resources = {
    cpu_request    = "200m"
    memory_request = "384Mi"
    memory_limit   = "512Mi"
  }

  # La gateway, le service de paiement et la fonction des billets, qui vérifient les réservations.
  allowed_from = ["api-gateway", "payment-service", "ticket"]
}
