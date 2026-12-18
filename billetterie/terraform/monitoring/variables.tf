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

variable "grafana_host" {
  description = "Nom de domaine de Grafana, servi par l'Ingress du cluster (Traefik, port 30080)."
  type        = string
  default     = "grafana.billetterie.local"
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

variable "sla_objectives" {
  description = <<-EOT
    Objectifs de disponibilité (SLA) par application, label app des pods ; « application » vaut pour la
    billetterie entière, disponible quand toutes les applications du parcours d'achat le sont (critical_apps). Tolérances calculées sur 30 jours.
  EOT
  type        = map(number)
  default = {
    application          = 0.99  # parcours complet : 7 h 12 d'indisponibilité tolérées par mois
    web                  = 0.999 # 43 min par mois
    api-gateway          = 0.999
    catalog-service      = 0.999
    booking-service      = 0.999
    payment-service      = 0.995 # dépend aussi de Stripe : 3 h 36 par mois
    notification-service = 0.99  # e-mails différés et renvoyés : 7 h 12 par mois
    ticket               = 0.99  # fonction Knative, démarrage à froid après mise à zéro
    catalog-db           = 0.999
    booking-db           = 0.999
    payment-db           = 0.999
    mailpit              = 0.95 # boîte de test
  }
}

variable "critical_apps" {
  description = "Applications sans lesquelles on ne peut plus réserver ni payer : la billetterie est indisponible si l'une l'est."
  type        = list(string)
  default     = ["web", "api-gateway", "catalog-service", "booking-service", "payment-service", "catalog-db", "booking-db", "payment-db"]
}
