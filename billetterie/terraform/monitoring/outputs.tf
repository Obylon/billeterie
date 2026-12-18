output "dashboard_url" {
  value = "http://${var.dashboard_host}:30080"
}

output "dashboard_user" {
  value = "admin"
}

output "dashboard_password" {
  description = "terraform output -raw dashboard_password"
  value       = random_password.dashboard.result
  sensitive   = true
}
