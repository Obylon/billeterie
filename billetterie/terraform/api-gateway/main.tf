# API gateway (Spring Cloud Gateway) : exposée sur /api du domaine public.

module "app" {
  source = "../modules/app"

  name              = "api-gateway"
  namespace         = var.namespace
  image             = var.image
  image_pull_secret = var.image_pull_secret
  replicas          = var.replicas
  port              = 8080
  metrics_path      = "/actuator/prometheus"
  run_as_user       = 10001

  env = {
    CATALOG_URL     = var.catalog_url
    BOOKING_URL     = var.booking_url
    PAYMENT_URL     = var.payment_url
    TICKET_URL      = var.ticket_url
    ALLOWED_ORIGINS = "http://${var.host},https://${var.host}"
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

  ingress = {
    host  = var.host
    path  = "/api"
    class = var.ingress_class
  }
}
