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
| `monitoring` | Supervision : Prometheus, Grafana, Loki, Alloy (namespace `monitoring`) | Ingress `http://grafana.billetterie.local` |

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

## Supervision : Prometheus, Grafana, Loki

Le projet `monitoring` installe, avec les charts Helm officiels publiés sur ghcr.io :

- **Prometheus** (kube-prometheus-stack) : métriques des conteneurs (CPU, mémoire, réseau, disque, via le kubelet), état des pods (kube-state-metrics), machines (node-exporter), et métriques des services de la billetterie ;
- **Loki** et **Alloy** : les logs de tous les conteneurs, avec leur niveau (error, warn, info, debug) ;
- **Grafana**, avec le tableau de bord « Billetterie — supervision des services », ouvert à la connexion.

```powershell
terraform -chdir=billetterie/terraform/monitoring init
terraform -chdir=billetterie/terraform/monitoring apply
terraform -chdir=billetterie/terraform/monitoring output -raw grafana_password
```

Grafana : http://grafana.billetterie.local:30080, utilisateur `admin` et le mot de passe affiché par la dernière commande. Ajouter `grafana.billetterie.local` au fichier hosts de Windows, avec la même adresse que `billetterie.local`.

Les services exposent leurs métriques : `/actuator/prometheus` pour les services Spring, `/metrics` pour le paiement et les notifications. Le module `app` pose les annotations `prometheus.io/*` sur leurs pods et ouvre leur NetworkPolicy au namespace `monitoring`. Après le premier déploiement de `monitoring`, réappliquer les projets des services pour que Prometheus les trouve.

Le tableau de bord, filtrable par service :

| Section | Contenu |
| --- | --- |
| Vue d'ensemble | services joignables, pods prêts, redémarrages, requêtes/s, taux d'erreurs 5xx, latence p95, CPU et mémoire |
| Disponibilité et SLA | disponibilité de la billetterie et de chaque application, objectif SLA, respecté ou non, budget d'erreur restant, temps d'indisponibilité, chronologie des pannes |
| Activité de la billetterie | places bloquées, payées, libérées, réservations expirées, montants encaissés et remboursés, e-mails |
| Requêtes HTTP | requêtes/s, erreurs, temps de réponse par service, routes les plus lentes |
| Conteneurs | CPU, mémoire (et part de la limite), réseau, disque, freinage CPU, redémarrages, état de chaque pod |
| Moteurs d'exécution | heap et GC de la JVM, connexions à la base, boucle d'événements Node.js, mémoire des processus |
| Nœuds | CPU, mémoire, disque de chaque machine |
| Logs | volume par niveau, erreurs par service, logs filtrables par service, niveau et texte |

### Disponibilité et SLA

Une application est **disponible** quand au moins un de ses pods est prêt (sonde readiness OK). La **billetterie** est disponible quand toutes les applications du parcours d'achat le sont : site, gateway, catalogue, réservation, paiement et leurs bases. Il suffit que l'une tombe pour qu'on ne puisse plus réserver ni payer. Le taux de requêtes réussies (sans erreur 5xx) est affiché à côté.

| Application | SLA | Indisponibilité tolérée par mois (30 jours) |
| --- | --- | --- |
| **Billetterie (parcours complet)** | **99 %** | 7 h 12 |
| `web`, `api-gateway`, `catalog-service`, `booking-service` | 99,9 % | 43 min |
| `catalog-db`, `booking-db`, `payment-db` | 99,9 % | 43 min |
| `payment-service` | 99,5 % | 3 h 36 (dépend aussi de Stripe) |
| `notification-service` | 99 % | 7 h 12 (e-mails réessayés, envoyés en différé) |
| `ticket` (fonction Knative) | 99 % | 7 h 12 (démarrage à froid après mise à zéro) |
| `mailpit` | 95 % | 36 h (boîte de test) |

Le SLA global est plus bas que celui de chaque application : huit applications en série, chacune à 99,9 % sauf le paiement à 99,5 %, donnent au mieux 0,999⁷ × 0,995 ≈ 98,8 % si leurs pannes ne se recouvrent pas. Avec une seule réplique par service et un seul nœud de contrôle, viser plus de 99 % ne serait pas tenable. Les objectifs se changent dans `sla_objectives` (fichier `terraform.tfvars`), la liste du parcours d'achat dans `critical_apps`.

Les règles Prometheus `billetterie:app_up`, `billetterie:application_up` et `billetterie:sla_objective` calculent ces valeurs ; les alertes `ApplicationIndisponible` et `BilletterieIndisponible` se lisent dans Grafana (Alertes) et dans Prometheus.

## À savoir

- Le state est local (`terraform.tfstate` dans chaque dossier, ignoré par git). Il contient le mot de passe de la base : le garder en lieu sûr, ou passer au backend `kubernetes` commenté dans `versions.tf`.
- PostgreSQL ne lit son mot de passe qu'à la création du volume. Détruire puis recréer `catalog-db` garde le volume, et donc l'ancien mot de passe, qui reste dans le state tant que celui-ci est conservé.
- `terraform destroy` sur `catalog-db` laisse le PersistentVolumeClaim `data-catalog-db-0` (de même pour `booking-db` et `payment-db`) : le supprimer à la main pour effacer les données.
- Mémoire : avec toutes les applications, des workers à 2 Go sont trop petits. Passer à 1 exemplaire (`replicas = 1` dans `terraform.tfvars`) ou donner 4 Go aux workers dans le `Vagrantfile`.
- Le site répond sur `http://billetterie.local:30080`, après avoir ajouté `192.168.253.12 billetterie.local` au fichier hosts du poste.
- Ces projets remplacent `k8s/` (Kustomize) : ne pas déployer les deux dans le même namespace.
