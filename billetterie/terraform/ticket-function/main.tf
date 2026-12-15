# Billet avec QR code : fonction Knative (Knative Serving installé par le rôle Ansible knative).
# Sans état, elle s'éteint quand personne ne l'appelle et redémarre en quelques millisecondes.

locals {
  name   = "ticket"
  labels = { app = local.name }
}

# Signe les QR codes : le même secret pour toutes les instances, et d'un démarrage à l'autre.
resource "random_password" "secret" {
  length  = 48
  special = false
}

resource "kubernetes_secret_v1" "ticket" {
  metadata {
    name      = local.name
    namespace = var.namespace
    labels    = local.labels
  }
  data = {
    TICKET_SECRET = random_password.secret.result
  }
}

# Réglages non secrets. Passés par envFrom avec le Secret : une liste env de plusieurs variables
# fait planter kubernetes_manifest sur les ressources Knative (bug du provider kubernetes 3.x).
resource "kubernetes_config_map_v1" "ticket" {
  metadata {
    name      = local.name
    namespace = var.namespace
    labels    = local.labels
  }
  data = {
    BOOKING_URL = var.booking_url
    PAYMENT_URL = var.payment_url
    # Le QR code mène à la page de contrôle du site.
    SITE_URL = var.site_url
  }
}

resource "kubernetes_manifest" "function" {
  manifest = {
    apiVersion = "serving.knative.dev/v1"
    kind       = "Service"
    metadata = {
      name      = local.name
      namespace = var.namespace
      labels = merge(local.labels, {
        # Joignable seulement dans le cluster : http://ticket.<namespace>.svc.cluster.local
        "networking.knative.dev/visibility" = "cluster-local"
      })
    }
    spec = {
      template = {
        metadata = {
          labels = local.labels
          annotations = {
            "autoscaling.knative.dev/min-scale" = tostring(var.min_scale)
            "autoscaling.knative.dev/max-scale" = tostring(var.max_scale)
            # Requêtes simultanées par instance avant d'en démarrer une autre.
            "autoscaling.knative.dev/target" = "50"
          }
        }
        spec = merge(var.image_pull_secret == null ? {} : { imagePullSecrets = [{ name = var.image_pull_secret }] }, {
          timeoutSeconds     = 30
          enableServiceLinks = false
          containers = [{
            image = var.image
            ports = [{ containerPort = 8080 }]
            envFrom = [
              { configMapRef = { name = local.name } },
              { secretRef = { name = local.name } },
            ]
            readinessProbe = { httpGet = { path = "/healthz" } }
            resources = {
              requests = { cpu = "10m", memory = "16Mi" }
              limits   = { memory = "64Mi" }
            }
            securityContext = {
              runAsNonRoot             = true
              runAsUser                = 65532
              allowPrivilegeEscalation = false
              readOnlyRootFilesystem   = true
              capabilities             = { drop = ["ALL"] }
              seccompProfile           = { type = "RuntimeDefault" }
            }
          }]
        })
      }
    }
  }

  # Knative ajoute ses propres annotations et étiquettes.
  computed_fields = ["metadata.annotations", "metadata.labels", "spec.template.metadata.annotations"]

  depends_on = [kubernetes_config_map_v1.ticket, kubernetes_secret_v1.ticket]

  wait {
    condition {
      type   = "Ready"
      status = "True"
    }
  }
}
