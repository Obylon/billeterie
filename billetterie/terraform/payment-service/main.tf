# Service de paiement (Node.js) : Stripe Checkout intégré au site, en mode test, base dans le Secret du projet payment-db.

# La clé Stripe reste dans un Secret, jamais dans la définition du Deployment.
resource "kubernetes_secret_v1" "stripe" {
  metadata {
    name      = "payment-stripe"
    namespace = var.namespace
  }
  data = {
    STRIPE_SECRET_KEY = var.stripe_secret_key
  }
}

module "app" {
  source = "../modules/app"

  name              = "payment-service"
  namespace         = var.namespace
  image             = var.image
  image_pull_secret = var.image_pull_secret
  replicas          = var.replicas
  port              = 8083
  metrics_path      = "/metrics"
  run_as_user       = 1000 # l'utilisateur node de l'image

  env = {
    BOOKING_URL      = var.booking_url
    NOTIFICATION_URL = var.notification_url
    # Adresse publique du site : Stripe y renvoie le client après le paiement.
    SITE_URL = var.site_url
    # Clé publiable (pk_test_…) : pas secrète, le navigateur s'en sert pour afficher le formulaire Stripe.
    STRIPE_PUBLISHABLE_KEY = var.stripe_publishable_key
  }

  secret_env = {
    DATABASE_URL      = { secret = var.db_secret, key = "DATABASE_URL" }
    STRIPE_SECRET_KEY = { secret = kubernetes_secret_v1.stripe.metadata[0].name, key = "STRIPE_SECRET_KEY" }
  }

  health = {
    liveness  = "/health/live"
    readiness = "/health/ready"
  }

  resources = {
    cpu_request    = "50m"
    memory_request = "96Mi"
    memory_limit   = "192Mi"
  }

  # La gateway, et la fonction des billets qui lit l'état du paiement.
  allowed_from = ["api-gateway", "ticket"]
}
