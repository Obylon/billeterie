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
  default     = "192.168.253.11:5000/billetterie/booking-service:0.1.0"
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

variable "db_secret" {
  description = "Secret créé par le projet booking-db : URL, utilisateur et mot de passe de la base."
  type        = string
  default     = "booking-db"
}

variable "catalog_url" {
  description = "Adresse interne du catalogue."
  type        = string
  default     = "http://catalog-service:8081"
}

variable "max_tickets" {
  description = "Nombre maximum de billets par réservation."
  type        = number
  default     = 10
}

variable "notification_url" {
  description = "Service de notifications ; vide pour n'envoyer aucun e-mail."
  type        = string
  default     = "http://notification-service:8084"
}
