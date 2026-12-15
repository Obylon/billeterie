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
  default     = "192.168.253.11:5000/billetterie/ticket-function:0.1.0"
}

variable "image_pull_secret" {
  description = "Secret docker-registry pour un registre privé ; null si le registre est public."
  type        = string
  default     = null
}

variable "min_scale" {
  description = "Instances gardées allumées : 0 pour éteindre la fonction quand personne ne l'appelle."
  type        = number
  default     = 0
}

variable "max_scale" {
  type    = number
  default = 3
}

variable "site_url" {
  description = "Adresse publique du site : le QR code mène à sa page de contrôle."
  type        = string
  default     = "http://billetterie.local:30080"
}

variable "booking_url" {
  type    = string
  default = "http://booking-service:8082"
}

variable "payment_url" {
  type    = string
  default = "http://payment-service:8083"
}
