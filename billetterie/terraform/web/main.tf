# Front Next.js : exposé à la racine du domaine public.

module "app" {
  source = "../modules/app"

  name              = "web"
  namespace         = var.namespace
  image             = var.image
  image_pull_secret = var.image_pull_secret
  replicas          = var.replicas
  port              = 3000
  run_as_user       = 1000

  env = {
    API_URL = var.api_url
  }

  health = {
    liveness         = "/healthz"
    readiness        = "/healthz"
    startup_failures = 20
  }

  resources = {
    cpu_request    = "100m"
    memory_request = "128Mi"
    memory_limit   = "384Mi"
  }

  writable_dirs = {
    tmp   = "/tmp"
    cache = "/app/.next/cache"
  }

  ingress = {
    host  = var.host
    path  = "/"
    class = var.ingress_class
  }
}
