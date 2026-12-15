output "url" {
  description = "Adresse du service dans le cluster."
  value       = "http://${kubernetes_service_v1.this.metadata[0].name}.${var.namespace}.svc:${var.port}"
}
