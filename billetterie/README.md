# Billetterie

Billetterie de spectacles en microservices : catalogue, réservation et paiement ont chacun leur propre base PostgreSQL ; les notifications envoient les e-mails ; une fonction Knative produit les billets avec QR code.

```
navigateur ──> web (Next.js, 3000) ──> api-gateway (8080) ─┬─> catalog-service (8081, Java) ──> PostgreSQL catalog
                                                          ├─> booking-service (8082, Java) ──> PostgreSQL booking
                                                          │        ├──> catalog-service (tarifs, jauge)
                                                          │        └──> notification-service
                                                          ├─> payment-service (8083, Node.js) ──> PostgreSQL payment
                                                                   ├──> Stripe (mode test)
                                                                   ├──> booking-service (montant, état)
                                                                   └──> notification-service
                                                          └─> ticket (fonction Knative, Go) : QR code signé, contrôle à l'entrée
                                                                   ├──> booking-service (/internal)
                                                                   └──> payment-service (/internal)
notification-service (8084, Python) ──SMTP──> Mailpit (boîte de test, 8025)
```

| Dossier | Contenu |
| --- | --- |
| `services/catalog-service` | Spring Boot 4.2, Java 21, JdbcClient, Flyway |
| `services/booking-service` | Spring Boot 4.2, Java 21, réservations uniquement |
| `services/payment-service` | Node.js 24, Fastify, Stripe Checkout intégré au site (mode test) |
| `services/notification-service` | Python 3.13, FastAPI, e-mails en SMTP |
| `services/ticket-function` | Go, fonction Knative : billet avec QR code et contrôle |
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

Pour le paiement en ligne, mettre les clés Stripe **de test** (secrète et publiable) dans un fichier `.env` à côté de `docker-compose.yml` (ignoré par git). Sans clé, le paiement en ligne est indisponible et les places bloquées expirent au bout de 15 minutes.

```sh
printf "STRIPE_SECRET_KEY=sk_test_...\nSTRIPE_PUBLISHABLE_KEY=pk_test_...\n" > .env
```

`latest` correspond à la branche `main`. Pour une autre version : `TAG=dev docker compose up` (une branche) ou `TAG=sha-0c3acb0 docker compose up` (un commit précis).

Pour reconstruire les images depuis le code local :

```sh
docker compose up --build
```

- Site : http://localhost:3000 (réservation depuis la fiche d'un spectacle, « Mes billets » pour retrouver, payer ou annuler)
- E-mails envoyés (Mailpit) : http://localhost:8025
- Carte de test Stripe : `4242 4242 4242 4242`, une date d'expiration future, n'importe quel cryptogramme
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
| `GET /api/booking/performances/{id}/availability` | `remaining` (places restantes) et `held` (places bloquées en attente de paiement) |
| `GET /api/payment/bookings/{reference}` | `email` (obligatoire) ; `UNPAID`, `PENDING`, `PAID` ou `REFUNDED` |
| `POST /api/payment/bookings/{reference}/checkout` | `{"email"}` ; renvoie `clientSecret` et `publishableKey`, de quoi afficher le formulaire Stripe dans la page |
| `POST /api/payment/bookings/{reference}/refund` | `{"email"}` ; rembourse une réservation annulée |
| `GET /api/ticket/bookings/{reference}` | `email` (obligatoire) ; billet : QR code SVG, jeton signé, adresse de contrôle |
| `GET /api/ticket/check/{jeton}` | contrôle à l'entrée : `valid`, titulaire, places, paiement, ou `reason` |

Seules les représentations à venir sont renvoyées. Les prix sont en centimes.

```sh
curl -i localhost:8080/api/booking/bookings -H 'Content-Type: application/json' -d '{
  "performanceId": "<id d une représentation>",
  "tickets": [{"tier": "Tarif plein", "quantity": 2}],
  "customer": {"name": "Camille Martin", "email": "camille@example.com", "phone": "06 12 34 56 78"}
}'
```

Le service de réservation garde la jauge de chaque représentation et les réservations dans sa base. Les tarifs et la capacité de la salle viennent du catalogue au moment de réserver : le prix payé est figé dans la réservation. Une réservation se retrouve avec sa référence (8 caractères) et l'e-mail du client. Erreurs au format `application/problem+json` : `409` complet ou représentation passée, `422` tarif inconnu ou trop de billets (10 par défaut, `BOOKING_MAX_TICKETS`), `503` catalogue injoignable.

Comme sur une billetterie officielle, réserver **bloque** les places 15 minutes (`PENDING`, `BOOKING_HOLD`) sans envoyer d'e-mail : le client a ce temps pour payer, un compte à rebours l'affiche. Payée, la réservation est confirmée (`CONFIRMED`) par le service de paiement et l'e-mail part avec le billet. Pas payée à temps, elle passe en `EXPIRED` et ses places reviennent en vente (balayage toutes les 10 s, avec une marge d'une minute `BOOKING_EXPIRY_GRACE` pour un paiement validé à la dernière seconde). Une annulation rend aussi les places. Le site affiche les places restantes et celles en cours de paiement, mises à jour toutes les 5 secondes.

Le paiement passe par Stripe Checkout intégré : le formulaire de Stripe s'affiche dans la page de la réservation, le client ne quitte pas le site. La carte se saisit dans le cadre sécurisé de Stripe et ne passe jamais par nos serveurs. Le paiement fini, et à chaque consultation, le service de paiement interroge Stripe sur les sessions en attente, sans webhook : ça marche aussi sur un cluster que Stripe ne peut pas joindre. Une tâche de fond fait de même toutes les 15 s : elle confirme un paiement même si le client a fermé l'onglet, ferme la session Stripe quand les 15 minutes sont écoulées, et rembourse d'office un paiement arrivé après la remise en vente des places. Le nom, l'e-mail et le téléphone du client sont enregistrés sur sa fiche client Stripe. Une réservation n'est payée qu'une fois ; si deux onglets paient, le second paiement est remboursé d'office. Seules les clés de test (`sk_test_`, `pk_test_`) sont acceptées.

Le billet est un QR code qui mène à la page `/controle/<jeton>` du site : le contrôleur le scanne avec son téléphone et voit si le billet est valide, combien de places il couvre et s'il reste à encaisser. Le jeton est la référence signée (HMAC-SHA256, secret `TICKET_SECRET`) : impossible d'en fabriquer un pour une autre réservation. Le billet n'existe qu'une fois la réservation payée ; une réservation annulée ou une représentation terminée le rendent invalide. Pour contrôler sans l'e-mail du client, la fonction lit les services de réservation et de paiement par leurs routes `/internal/...`, que la gateway n'expose pas.

Les e-mails (réservation payée avec le billet, annulation, remboursement) partent sans faire attendre les autres services : si l'envoi échoue, la réservation ou le paiement passe quand même.

## Déployer sur le cluster

Avec Terraform, un projet par application : voir [`terraform/README.md`](terraform/README.md).

## Données de démonstration

Seize spectacles fictifs sont chargés au premier démarrage, avec des dates calculées à partir de ce jour-là. Pour un catalogue vide, définir `FLYWAY_LOCATIONS=classpath:db/migration` avant le premier démarrage.

## Tests

```sh
cd services/catalog-service && mvn verify   # Docker requis (Testcontainers)
cd services/booking-service && mvn verify   # Docker requis (Testcontainers)
cd services/payment-service && npm install && npm test   # Docker requis (Testcontainers)
cd services/notification-service && pip install -r requirements-dev.txt && pytest
cd services/ticket-function && go test ./...
cd services/api-gateway && mvn verify
cd apps/web && npm run typecheck
```

## Ajouter un service

Créer `services/<nom>`, lui donner sa propre base, puis ajouter une route dans `services/api-gateway/src/main/resources/application.yml`, comme `/api/booking/**`.
