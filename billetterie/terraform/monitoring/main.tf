# Supervision du cluster et de la billetterie : Prometheus (métriques), Loki (logs), Alloy (collecte des logs),
# charts Helm officiels publiés sur ghcr.io, et le tableau de bord maison (apps/supervision) qui les lit.

resource "kubernetes_namespace_v1" "monitoring" {
  metadata {
    name = var.namespace
  }
}

locals {
  # Où vit chaque type de service pilotable dans l'API Kubernetes.
  control_api = {
    deployment  = { group = "apps", resource = "deployments" }
    statefulset = { group = "apps", resource = "statefulsets" }
    knative     = { group = "serving.knative.dev", resource = "services" }
  }
  settings = {
    namespace     = var.namespace
    app_namespace = var.app_namespace
    ingress_class = var.ingress_class
    retention     = var.retention
    storage_size  = var.storage_size
    slo           = var.slo_objectives
    sla           = var.sla_commitments
    critical_apps = join("|", var.critical_apps)
    critical      = length(var.critical_apps)
    scale_to_zero = var.scale_to_zero_apps
    # Services qu'on peut couper : à 0 pod demandé, ils comptent comme en panne.
    stoppable_deployments  = join("|", [for app, kind in var.controllable_apps : app if kind == "deployment"])
    stoppable_statefulsets = join("|", [for app, kind in var.controllable_apps : app if kind == "statefulset"])
  }
}

resource "helm_release" "loki" {
  name       = "loki"
  namespace  = kubernetes_namespace_v1.monitoring.metadata[0].name
  repository = "oci://ghcr.io/grafana-community/helm-charts"
  chart      = "loki"
  version    = var.chart_versions.loki
  values     = [templatefile("${path.module}/values/loki.yaml", local.settings)]
  timeout    = 600
}

resource "kubernetes_config_map_v1" "alloy" {
  metadata {
    name      = "alloy-config"
    namespace = kubernetes_namespace_v1.monitoring.metadata[0].name
  }
  data = {
    "config.alloy" = templatefile("${path.module}/config.alloy", local.settings)
  }
}

resource "helm_release" "alloy" {
  name       = "alloy"
  namespace  = kubernetes_namespace_v1.monitoring.metadata[0].name
  repository = "oci://ghcr.io/grafana/helm-charts"
  chart      = "alloy"
  version    = var.chart_versions.alloy
  values     = [file("${path.module}/values/alloy.yaml")]
  # Le premier téléchargement de l'image peut dépasser 5 minutes.
  timeout    = 600
  depends_on = [helm_release.loki, kubernetes_config_map_v1.alloy]
}

resource "helm_release" "prometheus" {
  name       = "prometheus"
  namespace  = kubernetes_namespace_v1.monitoring.metadata[0].name
  repository = "oci://ghcr.io/prometheus-community/charts"
  chart      = "kube-prometheus-stack"
  version    = var.chart_versions.kube_prometheus_stack
  values     = [templatefile("${path.module}/values/kube-prometheus-stack.yaml", local.settings)]
  timeout    = 900
  depends_on = [helm_release.loki]
}

# Le tableau de bord maison : SLI, SLO et SLA, conteneurs, requêtes et logs, mis à jour en direct.
resource "random_password" "dashboard" {
  length  = 20
  special = false
}

# Le mot de passe reste dans un Secret, jamais dans la définition du Deployment.
resource "kubernetes_secret_v1" "dashboard" {
  metadata {
    name      = "supervision"
    namespace = kubernetes_namespace_v1.monitoring.metadata[0].name
  }
  data = {
    DASHBOARD_PASSWORD = random_password.dashboard.result
  }
}

# Le tableau de bord peut couper, démarrer et redémarrer les services de la billetterie : lire et modifier
# leur Deployment ou StatefulSet, ceux de la liste seulement (resourceNames), dans le seul namespace billetterie.
resource "kubernetes_service_account_v1" "supervision" {
  metadata {
    name      = "supervision"
    namespace = kubernetes_namespace_v1.monitoring.metadata[0].name
  }
  automount_service_account_token = false
}

resource "kubernetes_role_v1" "supervision_control" {
  metadata {
    name      = "supervision-control"
    namespace = var.app_namespace
  }
  dynamic "rule" {
    for_each = { for kind in distinct(values(var.controllable_apps)) : kind => [for app, k in var.controllable_apps : app if k == kind] }
    content {
      api_groups     = [local.control_api[rule.key].group]
      resources      = [local.control_api[rule.key].resource]
      resource_names = rule.value
      verbs          = ["get", "patch"]
    }
  }
}

resource "kubernetes_role_binding_v1" "supervision_control" {
  metadata {
    name      = "supervision-control"
    namespace = var.app_namespace
  }
  role_ref {
    api_group = "rbac.authorization.k8s.io"
    kind      = "Role"
    name      = kubernetes_role_v1.supervision_control.metadata[0].name
  }
  subject {
    kind      = "ServiceAccount"
    name      = kubernetes_service_account_v1.supervision.metadata[0].name
    namespace = kubernetes_service_account_v1.supervision.metadata[0].namespace
  }
}

module "supervision" {
  source = "../modules/app"

  name              = "supervision"
  namespace         = kubernetes_namespace_v1.monitoring.metadata[0].name
  image             = var.supervision_image
  image_pull_secret = var.image_pull_secret
  replicas          = 1
  port              = 8090
  run_as_user       = 1000 # l'utilisateur node de l'image

  env = {
    PROMETHEUS_URL = "http://prometheus-kube-prometheus-prometheus.${var.namespace}.svc:9090"
    LOKI_URL       = "http://loki.${var.namespace}.svc:3100"
    APP_NAMESPACE  = var.app_namespace
    DASHBOARD_USER = "admin"
    REFRESH_MS     = "5000"
    CONTROL_APPS   = join(",", [for app, kind in var.controllable_apps : "${app}:${kind}"])
  }

  service_account = kubernetes_service_account_v1.supervision.metadata[0].name

  secret_env = {
    DASHBOARD_PASSWORD = { secret = kubernetes_secret_v1.dashboard.metadata[0].name, key = "DASHBOARD_PASSWORD" }
  }

  health = {
    liveness  = "/healthz"
    readiness = "/healthz"
  }

  resources = {
    cpu_request    = "20m"
    memory_request = "48Mi"
    memory_limit   = "128Mi"
  }

  writable_dirs = { tmp = "/tmp" }

  ingress = {
    host  = var.dashboard_host
    path  = "/"
    class = var.ingress_class
  }

  depends_on = [helm_release.prometheus, helm_release.loki, kubernetes_role_binding_v1.supervision_control]
}
