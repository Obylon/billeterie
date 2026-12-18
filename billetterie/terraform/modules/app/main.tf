# Une application sans état : Deployment, Service, et au besoin NetworkPolicy et Ingress.

terraform {
  required_providers {
    kubernetes = {
      source  = "hashicorp/kubernetes"
      version = "~> 3.6"
    }
  }
}

locals {
  labels = { app = var.name }
}

resource "kubernetes_service_v1" "this" {
  metadata {
    name      = var.name
    namespace = var.namespace
    labels    = local.labels
  }
  spec {
    selector = local.labels
    port {
      name        = length(var.extra_ports) > 0 ? "http" : null
      port        = var.port
      target_port = var.port
    }
    dynamic "port" {
      for_each = var.extra_ports
      content {
        name        = port.key
        port        = port.value
        target_port = port.value
      }
    }
  }
}

resource "kubernetes_deployment_v1" "this" {
  metadata {
    name      = var.name
    namespace = var.namespace
    labels    = local.labels
  }

  spec {
    replicas = var.replicas
    selector {
      match_labels = local.labels
    }

    template {
      metadata {
        labels = local.labels
        # Lues par Prometheus (projet monitoring) pour trouver les pods à surveiller.
        annotations = var.metrics_path == null ? {} : {
          "prometheus.io/scrape" = "true"
          "prometheus.io/path"   = var.metrics_path
          "prometheus.io/port"   = tostring(var.port)
        }
      }

      spec {
        # Pas de jeton Kubernetes dans les pods, sauf compte de service demandé (le tableau de bord).
        automount_service_account_token = var.service_account != null
        service_account_name            = var.service_account
        # Évite les variables d'environnement héritées des Services du namespace.
        enable_service_links = false

        dynamic "image_pull_secrets" {
          for_each = var.image_pull_secret == null ? [] : [var.image_pull_secret]
          content {
            name = image_pull_secrets.value
          }
        }

        security_context {
          run_as_non_root = true
          run_as_user     = var.run_as_user
          seccomp_profile {
            type = "RuntimeDefault"
          }
        }

        container {
          name  = var.name
          image = var.image

          dynamic "env" {
            for_each = var.env
            content {
              name  = env.key
              value = env.value
            }
          }

          dynamic "env" {
            for_each = var.secret_env
            content {
              name = env.key
              value_from {
                secret_key_ref {
                  name = env.value.secret
                  key  = env.value.key
                }
              }
            }
          }

          port {
            container_port = var.port
          }

          dynamic "port" {
            for_each = var.extra_ports
            content {
              name           = port.key
              container_port = port.value
            }
          }

          startup_probe {
            http_get {
              path = var.health.liveness
              port = var.port
            }
            period_seconds    = 3
            failure_threshold = var.health.startup_failures
          }

          liveness_probe {
            http_get {
              path = var.health.liveness
              port = var.port
            }
            timeout_seconds = 3
          }

          readiness_probe {
            http_get {
              path = var.health.readiness
              port = var.port
            }
            timeout_seconds = 3
            period_seconds  = 5
          }

          resources {
            requests = {
              cpu    = var.resources.cpu_request
              memory = var.resources.memory_request
            }
            limits = {
              memory = var.resources.memory_limit
            }
          }

          security_context {
            allow_privilege_escalation = false
            read_only_root_filesystem  = true
            capabilities {
              drop = ["ALL"]
            }
          }

          dynamic "volume_mount" {
            for_each = var.writable_dirs
            content {
              name       = volume_mount.key
              mount_path = volume_mount.value
            }
          }
        }

        dynamic "volume" {
          for_each = var.writable_dirs
          content {
            name = volume.key
            empty_dir {}
          }
        }
      }
    }
  }
}

resource "kubernetes_network_policy_v1" "this" {
  count = var.allowed_from == null ? 0 : 1

  metadata {
    name      = var.name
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
          match_expressions {
            key      = "app"
            operator = "In"
            values   = var.allowed_from
          }
        }
      }
      ports {
        port     = var.port
        protocol = "TCP"
      }
    }
    # Prometheus vient d'un autre namespace : il lit les métriques, sur le même port.
    dynamic "ingress" {
      for_each = var.metrics_path == null ? [] : [var.monitoring_namespace]
      content {
        from {
          namespace_selector {
            match_labels = { "kubernetes.io/metadata.name" = ingress.value }
          }
        }
        ports {
          port     = var.port
          protocol = "TCP"
        }
      }
    }
  }
}

resource "kubernetes_ingress_v1" "this" {
  count = var.ingress == null ? 0 : 1

  metadata {
    name      = var.name
    namespace = var.namespace
  }
  spec {
    # Sans classe, la classe par défaut du cluster est utilisée.
    ingress_class_name = var.ingress.class
    rule {
      host = var.ingress.host
      http {
        path {
          path      = var.ingress.path
          path_type = "Prefix"
          backend {
            service {
              name = kubernetes_service_v1.this.metadata[0].name
              port {
                number = var.port
              }
            }
          }
        }
      }
    }
  }
}
