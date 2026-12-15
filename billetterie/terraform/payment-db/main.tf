# Base PostgreSQL des paiements : StatefulSet, Service headless, Secret de connexion et NetworkPolicy.

locals {
  name   = "payment-db"
  labels = { app = local.name }
  db     = "payment"
  user   = "payment"
}

# Généré une fois et gardé dans le state : PostgreSQL ne lit ce mot de passe qu'à la création du volume.
resource "random_password" "db" {
  length  = 32
  special = false
}

# Lu par payment-service : il n'a besoin que du nom de ce Secret.
resource "kubernetes_secret_v1" "db" {
  metadata {
    name      = local.name
    namespace = var.namespace
    labels    = local.labels
  }
  data = {
    POSTGRES_PASSWORD = random_password.db.result
    DB_USER           = local.user
    DATABASE_URL      = "postgres://${local.user}:${random_password.db.result}@${local.name}:5432/${local.db}"
  }
}

resource "kubernetes_service_v1" "db" {
  metadata {
    name      = local.name
    namespace = var.namespace
    labels    = local.labels
  }
  spec {
    cluster_ip = "None"
    selector   = local.labels
    port {
      port = 5432
    }
  }
}

resource "kubernetes_stateful_set_v1" "db" {
  metadata {
    name      = local.name
    namespace = var.namespace
    labels    = local.labels
  }

  spec {
    service_name = kubernetes_service_v1.db.metadata[0].name
    replicas     = 1
    selector {
      match_labels = local.labels
    }

    template {
      metadata {
        labels = local.labels
      }

      spec {
        automount_service_account_token = false
        security_context {
          run_as_non_root = true
          run_as_user     = 70
          run_as_group    = 70
          fs_group        = 70
          seccomp_profile {
            type = "RuntimeDefault"
          }
        }

        container {
          name  = "postgres"
          image = var.image

          env {
            name  = "POSTGRES_DB"
            value = local.db
          }
          env {
            name  = "POSTGRES_USER"
            value = local.user
          }
          env {
            name = "POSTGRES_PASSWORD"
            value_from {
              secret_key_ref {
                name = kubernetes_secret_v1.db.metadata[0].name
                key  = "POSTGRES_PASSWORD"
              }
            }
          }
          env {
            name  = "PGDATA"
            value = "/var/lib/postgresql/data/pgdata"
          }

          port {
            container_port = 5432
          }

          readiness_probe {
            exec {
              command = ["pg_isready", "-h", "127.0.0.1", "-U", local.user]
            }
            period_seconds = 5
          }

          resources {
            requests = {
              cpu    = "100m"
              memory = "128Mi"
            }
            limits = {
              memory = "512Mi"
            }
          }

          security_context {
            allow_privilege_escalation = false
            capabilities {
              drop = ["ALL"]
            }
          }

          volume_mount {
            name       = "data"
            mount_path = "/var/lib/postgresql/data"
          }
        }
      }
    }

    volume_claim_template {
      metadata {
        name = "data"
      }
      spec {
        access_modes       = ["ReadWriteOnce"]
        storage_class_name = var.storage_class
        resources {
          requests = {
            storage = var.storage_size
          }
        }
      }
    }
  }

  # Le volume survit à un terraform destroy : le supprimer à la main si les données ne servent plus.
  wait_for_rollout = true
}

# Seul le service de paiement parle à sa base.
resource "kubernetes_network_policy_v1" "db" {
  metadata {
    name      = local.name
    namespace = var.namespace
  }
  spec {
    pod_selector {
      match_labels = local.labels
    }
    policy_types = ["Ingress"]
    ingress {
      from {
        pod_selector {
          match_labels = { app = "payment-service" }
        }
      }
      ports {
        port     = 5432
        protocol = "TCP"
      }
    }
  }
}
