output "secret" {
  description = "Secret à donner à booking-service (variable db_secret)."
  value       = kubernetes_secret_v1.db.metadata[0].name
}

output "password" {
  description = "Mot de passe de la base : terraform output -raw password."
  value       = random_password.db.result
  sensitive   = true
}
