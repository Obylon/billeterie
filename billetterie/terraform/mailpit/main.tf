# Mailpit : boîte e-mail de test. Reçoit en SMTP (port 1025) et affiche les e-mails sur http://<host>.

module "app" {
  source = "../modules/app"

  name              = "mailpit"
  namespace         = var.namespace
  image             = var.image
  image_pull_secret = var.image_pull_secret
  replicas          = 1
  port              = 8025
  extra_ports       = { smtp = 1025 }
  run_as_user       = 1000

  env = {
    # Garde les derniers e-mails seulement (stockés dans /tmp, perdus au redémarrage).
    MP_MAX_MESSAGES = "500"
  }

  health = {
    liveness  = "/livez"
    readiness = "/readyz"
  }

  resources = {
    cpu_request    = "20m"
    memory_request = "32Mi"
    memory_limit   = "128Mi"
  }

  ingress = {
    host  = var.host
    path  = "/"
    class = var.ingress_class
  }
}
