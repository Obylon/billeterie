output "url" {
  description = "Adresse de la fonction dans le cluster (à donner à api-gateway, variable ticket_url)."
  value       = "http://${local.name}.${var.namespace}.svc.cluster.local"
}
