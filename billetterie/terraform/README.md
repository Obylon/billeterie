# Déploiement Terraform

Un projet Terraform par application, chacun avec son propre state : on peut déployer, mettre à jour ou détruire une application sans toucher aux autres.

| Projet | Application | Exposition |
| --- | --- | --- |
| `catalog-db` | PostgreSQL (StatefulSet, volume de 5 Gi) | interne, joignable par `catalog-service` seulement |
| `catalog-service` | Service catalogue, port 8081 | interne, joignable par `api-gateway` et `booking-service` |
| `booking-db` | PostgreSQL des réservations (StatefulSet, volume de 5 Gi) | interne, joignable par `booking-service` seulement |
| `booking-service` | Service de réservation, port 8082 | interne, joignable par `api-gateway`, `payment-service` et `ticket` |
| `payment-db` | PostgreSQL des paiements (StatefulSet, volume de 5 Gi) | interne, joignable par `payment-service` seulement |
| `payment-service` | Service de paiement Node.js (Stripe en mode test), port 8083 | interne, joignable par `api-gateway` et `ticket` |
| `notification-service` | Service de notifications Python, port 8084 | interne, joignable par `booking-service` et `payment-service` |
| `ticket-function` | Fonction Knative des billets (QR code), port 8080, éteinte au repos | interne au cluster, `http://ticket.billetterie.svc.cluster.local` |
| `mailpit` | Boîte e-mail de test (SMTP 1025, interface web 8025) | Ingress `http://mail.billetterie.local` |
| `api-gateway` | API gateway, port 8080 | Ingress `http://<host>/api` |
| `web` | Front Next.js, port 3000 | Ingress `http://<host>/` |

`modules/app` regroupe ce qui est commun aux applications sans état (Deployment, Service, NetworkPolicy, Ingress). Chaque projet l'appelle avec ses propres réglages.

Les projets ne se lisent pas les uns les autres : ils se trouvent par les noms Kubernetes. `catalog-db` crée le Secret `catalog-db` (URL, utilisateur, mot de passe généré), que `catalog-service` lit dans le même namespace ; de même `booking-db` pour `booking-service` et `payment-db` pour `payment-service`.

## Prérequis

1. Le cluster préparé par le playbook Ansible, qui installe aussi ce dont les applications ont besoin :
   StorageClass `local-path` par défaut, Traefik comme contrôleur Ingress (port 30080 des nœuds),
   Knative Serving avec Kourier pour la fonction des billets,
   un registre d'images sur le master (`192.168.253.11:5000`) et le namespace `billetterie`.

   ```sh
   cd ansible && ansible-playbook -i inventory.ini site.yml
   ```

2. Le kubeconfig du cluster dans `~/.kube/config`, avec l'adresse du master (et non `127.0.0.1`).

3. Les images, construites sur le master et poussées dans son registre (Docker n'est pas nécessaire sur le poste) :

   ```powershell
   .\billetterie\scripts\construire-images.ps1
   ```

## Déployer

Depuis la racine du dépôt, dans l'ordre des dépendances, la base d'abord :

```powershell
foreach ($app in "catalog-db", "catalog-service", "booking-db", "booking-service", "mailpit", "notification-service", "payment-db", "payment-service", "ticket-function", "api-gateway", "web") {
  terraform -chdir="billetterie/terraform/$app" init
  terraform -chdir="billetterie/terraform/$app" apply
}
```

Chaque dossier a un `terraform.tfvars.example` à copier en `terraform.tfvars` pour régler l'image, le domaine, le contexte kubeconfig, etc.

Pour livrer une nouvelle version d'une seule application :

```powershell
.\billetterie\scripts\construire-images.ps1 -Tag 0.2.0
terraform -chdir=billetterie/terraform/web apply -var image=192.168.253.11:5000/billetterie/web:0.2.0
```

## Images publiées sur GitHub

À chaque push qui touche au code des applications, le workflow `.github/workflows/images.yml` construit les images et les publie sur `ghcr.io/obylon/billeterie/<app>`, avec plusieurs tags :

| Tag | Quand |
| --- | --- |
| `latest` | push sur `main` |
| nom de la branche (`dev`, …) | push sur cette branche |
| `sha-<commit>` | chaque push : version exacte, à préférer en production |
| `0.2.0` | tag git `v0.2.0` |

Pour déployer depuis GitHub plutôt que depuis le registre du master :

```powershell
terraform -chdir=billetterie/terraform/web apply -var image=ghcr.io/obylon/billeterie/web:sha-1234567
```

Les images restent privées après leur première publication : les passer en public (sur GitHub, Packages, l'image, Package settings, Change visibility), ou créer un Secret `docker-registry` dans le namespace et le donner à la variable `image_pull_secret`.

## Fonction Knative des billets

`ticket-function` déclare un Service Knative (`serving.knative.dev/v1`) : Knative démarre la fonction à la première requête et l'éteint après une minute sans appel. `min_scale = 1` dans `terraform.tfvars` garde une instance allumée. Pour la voir s'allumer et s'éteindre :

```powershell
kubectl -n billetterie get ksvc ticket
kubectl -n billetterie get pods -l app=ticket -w
```

Knative doit être installé avant le premier `apply` de ce projet (rôle Ansible `knative`, lancé par `site.yml`).

## Paiement Stripe et e-mails

Les clés Stripe **de test** (tableau de bord Stripe, Développeurs, Clés API) vont dans `billetterie/terraform/payment-service/terraform.tfvars` (ignoré par git) :

```hcl
stripe_secret_key      = "sk_test_..."
stripe_publishable_key = "pk_test_..."
```

Terraform range la clé secrète dans le Secret `payment-stripe` ; la clé publiable, qui n'a rien de secret, part au navigateur pour afficher le formulaire Stripe dans la page. Les clés de production (`sk_live_`, `pk_live_`) sont refusées. Sans clé, le site propose seulement de payer à la salle.

Les e-mails arrivent dans Mailpit, sur `http://mail.billetterie.local:30080`, après avoir ajouté `192.168.253.12 mail.billetterie.local` au fichier hosts du poste.

## À savoir

- Le state est local (`terraform.tfstate` dans chaque dossier, ignoré par git). Il contient le mot de passe de la base : le garder en lieu sûr, ou passer au backend `kubernetes` commenté dans `versions.tf`.
- PostgreSQL ne lit son mot de passe qu'à la création du volume. Détruire puis recréer `catalog-db` garde le volume, et donc l'ancien mot de passe, qui reste dans le state tant que celui-ci est conservé.
- `terraform destroy` sur `catalog-db` laisse le PersistentVolumeClaim `data-catalog-db-0` (de même pour `booking-db` et `payment-db`) : le supprimer à la main pour effacer les données.
- Mémoire : avec toutes les applications, des workers à 2 Go sont trop petits. Passer à 1 exemplaire (`replicas = 1` dans `terraform.tfvars`) ou donner 4 Go aux workers dans le `Vagrantfile`.
- Le site répond sur `http://billetterie.local:30080`, après avoir ajouté `192.168.253.12 billetterie.local` au fichier hosts du poste.
- Ces projets remplacent `k8s/` (Kustomize) : ne pas déployer les deux dans le même namespace.
