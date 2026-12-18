variable "kubeconfig_path" {
  description = "Kubeconfig du cluster (sur le master : /home/vagrant/.kube/config, à copier sur le poste)."
  type        = string
  default     = "~/.kube/config"
}

variable "kube_context" {
  description = "Contexte du kubeconfig ; null pour le contexte courant."
  type        = string
  default     = null
}

variable "namespace" {
  description = "Namespace de la supervision. Les NetworkPolicy des applications l'autorisent à lire leurs métriques."
  type        = string
  default     = "monitoring"
}

variable "app_namespace" {
  description = "Namespace des applications de la billetterie, suivies par le tableau de bord."
  type        = string
  default     = "billetterie"
}

variable "dashboard_host" {
  description = "Nom de domaine du tableau de bord de supervision, servi par l'Ingress du cluster (Traefik, port 30080)."
  type        = string
  default     = "supervision.billetterie.local"
}

variable "supervision_image" {
  description = "Image du tableau de bord de supervision (apps/supervision), registre et tag compris."
  type        = string
  default     = "192.168.253.11:5000/billetterie/supervision:0.8.6"
}

variable "image_pull_secret" {
  description = "Secret docker-registry pour un registre privé ; null si le registre est public."
  type        = string
  default     = null
}

variable "ingress_class" {
  description = "Classe d'Ingress ; null pour celle par défaut du cluster."
  type        = string
  default     = null
}

variable "retention" {
  description = "Durée de conservation des métriques et des logs."
  type        = string
  default     = "7d"
}

variable "storage_size" {
  description = "Taille des volumes de Prometheus et de Loki (StorageClass par défaut du cluster : local-path)."
  type        = string
  default     = "5Gi"
}

variable "chart_versions" {
  description = "Versions des charts Helm, publiés sur ghcr.io."
  type = object({
    kube_prometheus_stack = string
    loki                  = string
    alloy                 = string
  })
  default = {
    kube_prometheus_stack = "96.7.0"
    loki                  = "22.4.0"
    alloy                 = "1.17.0"
  }
}

variable "slo_objectives" {
  description = <<-EOT
    Objectif interne (SLO) de chaque service, label app des pods, et du total (« application ») : la cible que le
    SLI mesuré doit atteindre. 0.999 = 99,9 %, soit 43 min d'indisponibilité tolérées sur 30 jours.
  EOT
  type        = map(number)
  default = {
    application          = 0.999
    web                  = 0.999
    api-gateway          = 0.999
    catalog-service      = 0.999
    booking-service      = 0.999
    payment-service      = 0.999
    notification-service = 0.999
    ticket               = 0.999
    catalog-db           = 0.999
    booking-db           = 0.999
    payment-db           = 0.999
    mailpit              = 0.999
  }
}

variable "sla_commitments" {
  description = <<-EOT
    Engagement client (SLA) de chaque service et du total (« application ») : le seuil promis, plus bas que le SLO
    pour garder une marge. 0.995 = 99,5 %, soit 3 h 36 d'indisponibilité tolérées sur 30 jours.
  EOT
  type        = map(number)
  default = {
    application          = 0.995
    web                  = 0.995
    api-gateway          = 0.995
    catalog-service      = 0.995
    booking-service      = 0.995
    payment-service      = 0.995
    notification-service = 0.995
    ticket               = 0.995
    catalog-db           = 0.995
    booking-db           = 0.995
    payment-db           = 0.995
    mailpit              = 0.995
  }
}

variable "critical_apps" {
  description = "Applications sans lesquelles on ne peut plus réserver ni payer : la billetterie est indisponible si l'une l'est."
  type        = list(string)
  default     = ["web", "api-gateway", "catalog-service", "booking-service", "payment-service", "catalog-db", "booking-db", "payment-db"]
}

variable "controllable_apps" {
  description = "Services que le tableau de bord peut couper, démarrer et redémarrer, avec leur type (deployment, statefulset ; knative : redémarrer seulement)."
  type        = map(string)
  default = {
    "web"                  = "deployment"
    "api-gateway"          = "deployment"
    "catalog-service"      = "deployment"
    "booking-service"      = "deployment"
    "payment-service"      = "deployment"
    "notification-service" = "deployment"
    "mailpit"              = "deployment"
    "catalog-db"           = "statefulset"
    "booking-db"           = "statefulset"
    "payment-db"           = "statefulset"
    "ticket"               = "knative"
  }
  validation {
    condition     = alltrue([for kind in values(var.controllable_apps) : contains(["deployment", "statefulset", "knative"], kind)])
    error_message = "Chaque service doit être de type deployment, statefulset ou knative."
  }
}

variable "scale_to_zero_apps" {
  description = "Applications Knative éteintes quand personne ne s'en sert : sans pod, elles comptent comme disponibles (la première demande les rallume)."
  type        = list(string)
  default     = ["ticket"]
}
