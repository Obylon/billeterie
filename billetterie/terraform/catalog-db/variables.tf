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
  default = "postgres:17-alpine"
}

variable "storage_size" {
  type    = string
  default = "5Gi"
}

variable "storage_class" {
  description = "StorageClass du volume ; null pour celle par défaut du cluster."
  type        = string
  default     = null
}
