output "grafana_url" {
  value = "http://${var.grafana_host}:30080"
}

output "grafana_user" {
  value = "admin"
}

output "grafana_password" {
  description = "terraform output -raw grafana_password"
  value       = random_password.grafana.result
  sensitive   = true
}
