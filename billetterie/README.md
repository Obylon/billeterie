# Billetterie

Premier service d'une billetterie de spectacles : le catalogue, en lecture seule.

```
navigateur ──> web (Next.js, 3000) ──> api-gateway (8080) ──> catalog-service (8081) ──> PostgreSQL
```

| Dossier | Contenu |
| --- | --- |
| `services/catalog-service` | Spring Boot 4.2, Java 21, JdbcClient, Flyway |
| `services/api-gateway` | Spring Cloud Gateway 2026.0 |
| `apps/web` | Next.js 16, React Three Fiber (3D), Motion (animations) |
| `k8s` | Manifests Kubernetes (Kustomize) |
| `terraform` | Un projet Terraform par application (voir `terraform/README.md`) |

## Lancer en local

Avec les images publiées sur GitHub (`ghcr.io/obylon/billeterie`), sans rien compiler, sur processeur Intel/AMD ou ARM (Mac Apple Silicon) :

```sh
git clone https://github.com/Obylon/billeterie && cd billeterie/billetterie
docker compose pull && docker compose up
```

`latest` correspond à la branche `main`. Pour une autre version : `TAG=dev docker compose up` (une branche) ou `TAG=sha-0c3acb0 docker compose up` (un commit précis).

Pour reconstruire les images depuis le code local :

```sh
docker compose up --build
```

- Site : http://localhost:3000
- API par la gateway : http://localhost:8080/api/catalog/events
- Documentation OpenAPI : http://localhost:8081/swagger-ui.html

Pour travailler sur le front seul, avec l'API lancée par Compose :

```sh
docker compose up -d --build api-gateway
cd apps/web && npm install && npm run dev
```

## API

| Route | Paramètres |
| --- | --- |
| `GET /api/catalog/events` | `q`, `category`, `city`, `featured`, `from`, `to` (ISO 8601), `page`, `size` (100 max) |
| `GET /api/catalog/events/{slug}` | |
| `GET /api/catalog/categories` | |
| `GET /api/catalog/cities` | |

Seules les représentations à venir sont renvoyées. Les prix sont en centimes.

## Déployer sur le cluster

1. Construire et pousser les trois images (ajouter `--platform linux/amd64` depuis un Mac Apple Silicon vers des nœuds amd64) :

   ```sh
   REGISTRY=registry.example.com/billetterie
   for app in services/catalog-service services/api-gateway apps/web; do
     docker build -t "$REGISTRY/$(basename $app):0.1.0" "$app"
     docker push "$REGISTRY/$(basename $app):0.1.0"
   done
   ```

2. Mettre le même registre dans `k8s/kustomization.yaml` et le nom de domaine dans `k8s/ingress.yaml` et `k8s/api-gateway.yaml` (`ALLOWED_ORIGINS`).

3. Créer le mot de passe de la base, puis appliquer :

   ```sh
   echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" > k8s/secret.env
   kubectl apply -k k8s
   kubectl -n billetterie get pods -w
   ```

`k8s/secret.env` est ignoré par git. Conservez-le : PostgreSQL ne lit ce mot de passe qu'à la création du volume. Un registre privé demande aussi un `imagePullSecret`, et le cluster doit avoir un contrôleur Ingress et une StorageClass par défaut.

## Données de démonstration

Seize spectacles fictifs sont chargés au premier démarrage, avec des dates calculées à partir de ce jour-là. Pour un catalogue vide, définir `FLYWAY_LOCATIONS=classpath:db/migration` avant le premier démarrage.

## Tests

```sh
cd services/catalog-service && mvn verify   # Docker requis (Testcontainers)
cd services/api-gateway && mvn verify
cd apps/web && npm run typecheck
```

## Ajouter un service

Créer `services/<nom>`, lui donner sa propre base, puis ajouter une route dans `services/api-gateway/src/main/resources/application.yml` (par exemple `/api/booking/**`).
