terraform {
  required_version = ">= 1.6"

  required_providers {
    kubernetes = {
      source  = "hashicorp/kubernetes"
      version = "~> 3.6"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.9"
    }
  }

  # State local par défaut (terraform.tfstate dans ce dossier, ignoré par git).
  # Pour le partager, décommenter un backend, par exemple dans le cluster lui-même :
  # backend "kubernetes" {
  #   secret_suffix = "ticket-function"
  #   namespace     = "billetterie"
  #   config_path   = "~/.kube/config"
  # }
}
