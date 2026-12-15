#!/usr/bin/env bash
# Construit les trois images et les pousse dans le registre du master. Lancé sur master1 par construire-images.ps1.
set -euo pipefail

tag="${1:-0.1.0}"
registry="${REGISTRY:-localhost:5000}"
cd "$(dirname "$0")/.."

for app in services/catalog-service services/api-gateway apps/web; do
  image="$registry/billetterie/$(basename "$app"):$tag"
  echo "==> $image"
  docker build --network host -t "$image" "$app"
  docker push "$image"
done
