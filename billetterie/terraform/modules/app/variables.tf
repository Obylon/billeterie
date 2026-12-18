variable "name" {
  description = "Nom de l'application : nom du Deployment, du Service et label app."
  type        = string
}

variable "namespace" {
  type = string
}

variable "image" {
  description = "Image complète, registre et tag compris."
  type        = string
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

variable "port" {
  type = number
}

variable "extra_ports" {
  description = "Ports supplémentaires du Service et du conteneur : nom = port (ex. smtp = 1025)."
  type        = map(number)
  default     = {}
}

variable "env" {
  description = "Variables d'environnement en clair."
  type        = map(string)
  default     = {}
}

variable "secret_env" {
  description = "Variables d'environnement lues dans un Secret : NOM = { secret, key }."
  type        = map(object({ secret = string, key = string }))
  default     = {}
}

variable "health" {
  description = "Chemins HTTP des sondes, et nombre d'échecs tolérés au démarrage (toutes les 3 s)."
  type = object({
    liveness         = string
    readiness        = string
    startup_failures = optional(number, 60)
  })
}

variable "resources" {
  type = object({
    cpu_request    = string
    memory_request = string
    memory_limit   = string
  })
}

variable "run_as_user" {
  type = number
}

variable "writable_dirs" {
  description = "Dossiers inscriptibles (emptyDir), le reste du système de fichiers est en lecture seule : nom = chemin."
  type        = map(string)
  default     = { tmp = "/tmp" }
}

variable "allowed_from" {
  description = "Labels app des seuls pods autorisés à joindre ce service ; null pour ne pas poser de NetworkPolicy."
  type        = list(string)
  default     = null
}

variable "ingress" {
  description = "Expose le service sur un chemin d'un hôte ; null pour ne pas l'exposer."
  type = object({
    host  = string
    path  = string
    class = optional(string)
  })
  default = null
}

variable "metrics_path" {
  description = "Chemin des métriques Prometheus sur le port du service (ex. /actuator/prometheus) ; null si l'application n'en expose pas."
  type        = string
  default     = null
}

variable "monitoring_namespace" {
  description = "Namespace de la supervision (Prometheus), autorisé à lire les métriques malgré la NetworkPolicy."
  type        = string
  default     = "monitoring"
}

variable "service_account" {
  description = "Compte de service Kubernetes des pods, avec son jeton monté ; null : aucun accès à l'API Kubernetes."
  type        = string
  default     = null
}
