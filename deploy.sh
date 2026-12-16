#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
image="${REGISTRY:-docker.io/andpra70}/${IMAGE_NAME:-neural}:${TAG:-latest}"
base="${VITE_APP_BASE:-/neural/}"
if [[ ! "$base" =~ ^/([a-zA-Z0-9_-]+/)*$ ]]; then
  echo 'VITE_APP_BASE deve essere / oppure un percorso come /neural/.' >&2
  exit 2
fi
docker build --build-arg "VITE_APP_BASE=$base" -t "$image" .
docker push "$image"
./deploy-server.sh "${SERVICE_NAME:-neural}"
