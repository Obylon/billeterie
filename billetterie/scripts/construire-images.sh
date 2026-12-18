#!/usr/bin/env bash
# Construit les images et les pousse dans le registre du master. Lancé sur master1 par construire-images.ps1.
set -euo pipefail

tag="${1:-0.1.0}"
registry="${REGISTRY:-localhost:5000}"
# Lancé en fichier : se placer dans billetterie/. Lu sur stdin (bash -s) : on y est déjà.
if [ -f "$0" ]; then cd "$(dirname "$0")/.."; fi

image=""
trap 'echo "ÉCHEC pendant la construction ou l envoi de : $image" >&2' ERR

for app in services/catalog-service services/booking-service services/payment-service services/notification-service services/ticket-function services/api-gateway apps/web apps/supervision; do
  image="$registry/billetterie/$(basename "$app"):$tag"
  echo "==> $image"
  docker build --network host -t "$image" "$app"
  docker push "$image"
done
