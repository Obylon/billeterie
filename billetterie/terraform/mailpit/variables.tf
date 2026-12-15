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
  type    = string
  default = "axllent/mailpit:v1.35"
}

variable "image_pull_secret" {
  type    = string
  default = null
}

variable "host" {
  description = "Nom d'hôte de l'interface web de Mailpit (à ajouter au fichier hosts du poste)."
  type        = string
  default     = "mail.billetterie.local"
}

variable "ingress_class" {
  description = "Classe d'Ingress ; null pour celle par défaut du cluster."
  type        = string
  default     = null
}
