# Billetterie

Billetterie de spectacles : un catalogue en lecture seule et un service de réservation, chacun avec sa propre base PostgreSQL.

```
navigateur ──> web (Next.js, 3000) ──> api-gateway (8080) ─┬─> catalog-service (8081) ──> PostgreSQL catalog
                                                          └─> booking-service (8082) ──> PostgreSQL booking
                                                                     └──> catalog-service (tarifs, jauge)
```

| Dossier | Contenu |
| --- | --- |
| `services/catalog-service` | Spring Boot 4.2, Java 21, JdbcClient, Flyway |
| `services/booking-service` | Spring Boot 4.2, Java 21, réservations uniquement |
| `services/api-gateway` | Spring Cloud Gateway 2026.0 |
| `apps/web` | Next.js 16, React Three Fiber (3D), Motion (animations) |
| `k8s` | Ancien déploiement Kustomize, catalogue seul (remplacé par `terraform`) |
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

- Site : http://localhost:3000 (réservation depuis la fiche d'un spectacle, « Mes billets » pour retrouver ou annuler)
- API par la gateway : http://localhost:8080/api/catalog/events
- Documentation OpenAPI : http://localhost:8081/swagger-ui.html (catalogue), http://localhost:8082/swagger-ui.html (réservations)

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

| `GET /api/catalog/performances/{id}` | une représentation avec sa salle, sa jauge et ses tarifs |
| `POST /api/booking/bookings` | corps JSON, voir ci-dessous ; `201` et en-tête `Location` |
| `GET /api/booking/bookings/{reference}` | `email` (obligatoire) |
| `DELETE /api/booking/bookings/{reference}` | `email` (obligatoire) ; annule et rend les places |
| `GET /api/booking/performances/{id}/availability` | places restantes |

Seules les représentations à venir sont renvoyées. Les prix sont en centimes.

```sh
curl -i localhost:8080/api/booking/bookings -H 'Content-Type: application/json' -d '{
  "performanceId": "<id d une représentation>",
  "tickets": [{"tier": "Tarif plein", "quantity": 2}],
  "customer": {"name": "Camille Martin", "email": "camille@example.com"}
}'
```

Le service de réservation garde la jauge de chaque représentation et les réservations dans sa base. Les tarifs et la capacité de la salle viennent du catalogue au moment de réserver : le prix payé est figé dans la réservation. Une réservation se retrouve avec sa référence (8 caractères) et l'e-mail du client. Erreurs au format `application/problem+json` : `409` complet ou représentation passée, `422` tarif inconnu ou trop de billets (10 par défaut, `BOOKING_MAX_TICKETS`), `503` catalogue injoignable.

## Déployer sur le cluster

Avec Terraform, un projet par application : voir [`terraform/README.md`](terraform/README.md).

## Données de démonstration

Seize spectacles fictifs sont chargés au premier démarrage, avec des dates calculées à partir de ce jour-là. Pour un catalogue vide, définir `FLYWAY_LOCATIONS=classpath:db/migration` avant le premier démarrage.

## Tests

```sh
cd services/catalog-service && mvn verify   # Docker requis (Testcontainers)
cd services/booking-service && mvn verify   # Docker requis (Testcontainers)
cd services/api-gateway && mvn verify
cd apps/web && npm run typecheck
```

## Ajouter un service

Créer `services/<nom>`, lui donner sa propre base, puis ajouter une route dans `services/api-gateway/src/main/resources/application.yml`, comme `/api/booking/**`.
