# Service catalogue (Spring Boot) : lit sa connexion dans le Secret du projet catalog-db.

module "app" {
  source = "../modules/app"

  name              = "catalog-service"
  namespace         = var.namespace
  image             = var.image
  image_pull_secret = var.image_pull_secret
  replicas          = var.replicas
  port              = 8081
  metrics_path      = "/actuator/prometheus"
  run_as_user       = 10001

  # Sans les données de démo, le catalogue démarre vide (à décider avant le premier démarrage).
  env = var.demo_data ? {} : { FLYWAY_LOCATIONS = "classpath:db/migration" }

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

  # La gateway et le service de réservation (tarifs, jauge) parlent au catalogue.
  allowed_from = ["api-gateway", "booking-service"]
}
