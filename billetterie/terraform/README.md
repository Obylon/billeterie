# Déploiement Terraform

Un projet Terraform par application, chacun avec son propre state : on peut déployer, mettre à jour ou détruire une application sans toucher aux autres.

| Projet | Application | Exposition |
| --- | --- | --- |
| `catalog-db` | PostgreSQL (StatefulSet, volume de 5 Gi) | interne, joignable par `catalog-service` seulement |
| `catalog-service` | Service catalogue, port 8081 | interne, joignable par `api-gateway` seulement |
| `api-gateway` | API gateway, port 8080 | Ingress `http://<host>/api` |
| `web` | Front Next.js, port 3000 | Ingress `http://<host>/` |

`modules/app` regroupe ce qui est commun aux trois applications sans état (Deployment, Service, NetworkPolicy, Ingress). Chaque projet l'appelle avec ses propres réglages.

Les projets ne se lisent pas les uns les autres : ils se trouvent par les noms Kubernetes. `catalog-db` crée le Secret `catalog-db` (URL, utilisateur, mot de passe généré), que `catalog-service` lit dans le même namespace.

## Prérequis

- Le kubeconfig du cluster sur le poste qui lance Terraform. Sur le master Vagrant, il est dans `/home/vagrant/.kube/config`.
- Un contrôleur Ingress et une StorageClass par défaut dans le cluster. Le cluster monté par Ansible n'en a pas encore ; sinon, renseigner `ingress_class` et `storage_class`.
- Les trois images poussées dans un registre que les nœuds peuvent lire (voir le README principal).
- Le namespace, créé une seule fois :

  ```sh
  kubectl create namespace billetterie
  ```

## Déployer

Dans l'ordre des dépendances, la base d'abord :

```sh
for app in catalog-db catalog-service api-gateway web; do
  terraform -chdir=$app init
  terraform -chdir=$app apply
done
```

Chaque dossier a un `terraform.tfvars.example` à copier en `terraform.tfvars` pour régler l'image, le domaine, le contexte kubeconfig, etc.

Pour livrer une nouvelle version d'une seule application :

```sh
terraform -chdir=web apply -var image=registry.example.com/billetterie/web:0.2.0
```

## À savoir

- Le state est local (`terraform.tfstate` dans chaque dossier, ignoré par git). Il contient le mot de passe de la base : le garder en lieu sûr, ou passer au backend `kubernetes` commenté dans `versions.tf`.
- PostgreSQL ne lit son mot de passe qu'à la création du volume. Détruire puis recréer `catalog-db` garde le volume, et donc l'ancien mot de passe, qui reste dans le state tant que celui-ci est conservé.
- `terraform destroy` sur `catalog-db` laisse le PersistentVolumeClaim `data-catalog-db-0` : le supprimer à la main pour effacer les données.
- Ces projets remplacent `k8s/` (Kustomize) : ne pas déployer les deux dans le même namespace.
