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
  default     = "registry.example.com/billetterie/web:0.1.0"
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

variable "api_url" {
  description = "Adresse de l'API gateway, appelée par le serveur Next.js depuis le cluster."
  type        = string
  default     = "http://api-gateway:8080"
}
