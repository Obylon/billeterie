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
  description = "Namespace commun aux applications, créé une fois avant le premier déploiement."
  type        = string
  default     = "billetterie"
}

variable "image" {
  description = "Image complète, registre et tag compris."
  type        = string
  default     = "192.168.253.11:5000/billetterie/api-gateway:0.1.0"
}

variable "image_pull_secret" {
  description = "Secret docker-registry pour un registre privé ; null si le registre est public."
  type        = string
  default     = null
}

variable "replicas" {
  type    = number
  default = 2
}

variable "host" {
  description = "Nom de domaine public du site."
  type        = string
  default     = "billetterie.local"
}

variable "ingress_class" {
  description = "Classe d'Ingress ; null pour celle par défaut du cluster."
  type        = string
  default     = null
}

variable "catalog_url" {
  type    = string
  default = "http://catalog-service:8081"
}

variable "booking_url" {
  type    = string
  default = "http://booking-service:8082"
}

variable "payment_url" {
  type    = string
  default = "http://payment-service:8083"
}

variable "ticket_url" {
  description = "Fonction Knative des billets (projet ticket-function)."
  type        = string
  default     = "http://ticket.billetterie.svc.cluster.local"
}
