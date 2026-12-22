#!/usr/bin/env bash
set -euo pipefail

port="${SEARXNG_PORT:-8080}"
url="http://127.0.0.1:$port"
image=searxng/searxng:latest

if ! command -v docker >/dev/null || ! docker info >/dev/null 2>&1; then
  printf '%s\n' 'Docker non è disponibile. Avvialo per usare SearXNG.' >&2
  exit 1
fi

if state=$(docker container inspect --format '{{.Config.Image}} {{.State.Running}} {{with index .HostConfig.PortBindings "8080/tcp"}}{{(index . 0).HostPort}}{{end}}' searxng 2>/dev/null); then
  read -r existing_image running existing_port <<< "$state"
  if [[ "$existing_image" != "$image" || "$existing_port" != "$port" ]]; then
    printf 'Il container searxng esiste con immagine o porta diversa da %s sulla porta %s.\n' "$image" "$port" >&2
    exit 1
  fi
  if [[ "$running" != true ]]; then
    docker start searxng >/dev/null
  fi
else
  docker run -d --name searxng -p "$port:8080" "$image" >/dev/null
fi

wait_for_searxng() {
  for ((attempt=0; attempt<30; attempt++)); do
    if curl -fsS --max-time 2 "$url/" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  printf 'SearXNG non risponde su %s. Controlla docker logs searxng.\n' "$url" >&2
  return 1
}

wait_for_searxng
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
change=$(docker exec -i searxng sh -c '
  if [ -x /usr/local/searxng/.venv/bin/python ]; then
    exec /usr/local/searxng/.venv/bin/python -
  fi
  exec python3 -
' < "$script_dir/enable-json.py")
if [[ "$change" == updated ]]; then
  printf 'Abilitato il formato JSON in SearXNG. Riavvio del servizio...\n'
  docker restart searxng >/dev/null
  wait_for_searxng
fi

printf 'SearXNG disponibile su %s con formato JSON abilitato.\n' "$url"
