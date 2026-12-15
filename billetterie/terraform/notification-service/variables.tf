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
  default     = "192.168.253.11:5000/billetterie/notification-service:0.1.0"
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

variable "smtp_host" {
  description = "Serveur SMTP : Mailpit (projet mailpit) par défaut."
  type        = string
  default     = "mailpit"
}

variable "smtp_port" {
  type    = number
  default = 1025
}

variable "mail_from" {
  type    = string
  default = "Souche <billetterie@souche.local>"
}

variable "site_url" {
  description = "Adresse publique du site, pour les liens des e-mails."
  type        = string
  default     = "http://billetterie.local:30080"
}
