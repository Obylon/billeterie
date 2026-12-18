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
  default     = "192.168.253.11:5000/billetterie/payment-service:0.1.0"
}

variable "image_pull_secret" {
  description = "Secret docker-registry pour un registre privé ; null si le registre est public."
  type        = string
  default     = null
}

variable "replicas" {
  type    = number
  default = 1
}

variable "db_secret" {
  description = "Secret créé par le projet payment-db."
  type        = string
  default     = "payment-db"
}

variable "stripe_secret_key" {
  description = "Clé secrète Stripe de TEST (sk_test_…), à mettre dans terraform.tfvars ; vide pour désactiver le paiement en ligne."
  type        = string
  default     = ""
  sensitive   = true

  validation {
    condition     = var.stripe_secret_key == "" || can(regex("^(sk|rk)_test_", var.stripe_secret_key))
    error_message = "Seule une clé Stripe de test (sk_test_… ou rk_test_…) est acceptée."
  }
}

variable "stripe_publishable_key" {
  description = "Clé publiable Stripe de TEST (pk_test_…), qui va avec la clé secrète : le site s'en sert pour afficher le paiement dans sa page."
  type        = string
  default     = ""

  validation {
    condition     = var.stripe_publishable_key == "" || can(regex("^pk_test_", var.stripe_publishable_key))
    error_message = "Seule une clé publiable Stripe de test (pk_test_…) est acceptée."
  }
}

variable "site_url" {
  description = "Adresse publique du site, où Stripe renvoie le client après paiement."
  type        = string
  default     = "http://billetterie.local:30080"
}

variable "booking_url" {
  type    = string
  default = "http://booking-service:8082"
}

variable "notification_url" {
  type    = string
  default = "http://notification-service:8084"
}
