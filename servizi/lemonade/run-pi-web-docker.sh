#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
test_dir="$script_dir/test"
image_name='atlante-pi-web:latest'
container_name='atlante-pi-web'

if [[ ${1:-} == --help ]]; then
  echo 'Uso: run-pi-web-docker.sh [docker run options]'
  echo 'Monta esclusivamente gwen3.5-9B/test in /workspace/test.'
  exit 0
fi

if ! command -v docker >/dev/null; then
  echo 'Docker non trovato.' >&2
  exit 1
fi

if [[ ! -d $test_dir ]]; then
  echo "Directory non trovata: $test_dir" >&2
  exit 1
fi

docker build --tag "$image_name" --file "$script_dir/Dockerfile.pi" "$script_dir"

docker rm --force "$container_name" >/dev/null 2>&1 || true

docker run --rm \
  --name "$container_name" \
  --network host \
  --mount "type=bind,src=$test_dir,dst=/workspace/test" \
  --workdir /workspace/test \
  --cap-drop=ALL \
  --security-opt=no-new-privileges \
  --env "PI_WEB_PASSWORD=${PI_WEB_PASSWORD:-}" \
  --env "PI_WEB_ALLOWED_HOSTS=${PI_WEB_ALLOWED_HOSTS:-belle.iliadboxos.it}" \
  --env "LEMONADE_BASE_URL=${LEMONADE_BASE_URL:-http://127.0.0.1:13305/v1}" \
  --env "LEMONADE_MODEL=${LEMONADE_MODEL:-user.Qwen3.5-9B-abliterated}" \
  "$image_name" \
  --hostname 0.0.0.0 \
  "$@"
