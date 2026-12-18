# Supervision du cluster et de la billetterie : Prometheus (métriques), Loki (logs), Alloy (collecte des logs)
# et Grafana avec un tableau de bord par service. Charts Helm officiels, publiés sur ghcr.io.

resource "kubernetes_namespace_v1" "monitoring" {
  metadata {
    name = var.namespace
  }
}

resource "random_password" "grafana" {
  length  = 20
  special = false
}

# Le mot de passe de Grafana reste dans un Secret : il n'apparaît pas dans les valeurs Helm.
resource "kubernetes_secret_v1" "grafana_admin" {
  metadata {
    name      = "grafana-admin"
    namespace = kubernetes_namespace_v1.monitoring.metadata[0].name
  }
  data = {
    admin-user     = "admin"
    admin-password = random_password.grafana.result
  }
}

# Le tableau de bord de la billetterie : le sidecar de Grafana charge les ConfigMap marquées grafana_dashboard.
resource "kubernetes_config_map_v1" "dashboard" {
  metadata {
    name      = "billetterie-supervision"
    namespace = kubernetes_namespace_v1.monitoring.metadata[0].name
    labels    = { grafana_dashboard = "1" }
  }
  data = {
    "billetterie-supervision.json" = replace(file("${path.module}/dashboards/billetterie-supervision.json"), "$${app_namespace}", var.app_namespace)
  }
}

locals {
  settings = {
    namespace     = var.namespace
    app_namespace = var.app_namespace
    grafana_host  = var.grafana_host
    ingress_class = var.ingress_class
    retention     = var.retention
    storage_size  = var.storage_size
    sla           = var.sla_objectives
    critical_apps = join("|", var.critical_apps)
    critical      = length(var.critical_apps)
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
  depends_on = [kubernetes_secret_v1.grafana_admin, kubernetes_config_map_v1.dashboard, helm_release.loki]
}
