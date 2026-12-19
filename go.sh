#!/usr/bin/env bash
set -euo pipefail

project_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$project_dir"

if ! command -v bun >/dev/null 2>&1; then
  printf '%s\n' 'Errore: Bun non è installato o non è nel PATH.' >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  printf '%s\n' 'Errore: Node.js non è installato o non è nel PATH.' >&2
  exit 1
fi

if [[ ! -d node_modules/node-pty ]]; then
  printf '%s\n' 'Installazione delle dipendenze web...'
  bun install --ignore-scripts
fi

if [[ -z "${PLAYWRIGHT_EXECUTABLE_PATH:-}" ]]; then
  playwright_browser="$(node --input-type=module -e "import { chromium } from 'playwright'; console.log(chromium.executablePath())")"
  if [[ ! -x "$playwright_browser" ]]; then
    printf '%s\n' 'Installazione di Chromium per Playwright...'
    bunx playwright install chromium
  fi
fi

bun run terminal:prepare

if ! command -v curl >/dev/null 2>&1; then
  printf '%s\n' 'Errore: curl è necessario per verificare la disponibilità dei servizi.' >&2
  exit 1
fi

export OLLAMA_HOST="${OLLAMA_HOST:-127.0.0.1:11434}"
export OLLAMA_BASE_URL="${OLLAMA_BASE_URL:-http://$OLLAMA_HOST}"
export SEARXNG_BASE_URL="${SEARXNG_BASE_URL:-http://127.0.0.1:${SEARXNG_PORT:-8080}}"

ollama_pid=''
cleanup() {
  if [[ -n "$ollama_pid" ]]; then
    kill "$ollama_pid" 2>/dev/null || true
    wait "$ollama_pid" 2>/dev/null || true
  fi
}
trap cleanup EXIT

ollama_available() {
  curl -fsS --max-time 2 "${OLLAMA_BASE_URL%/}/api/tags" >/dev/null 2>&1
}

if ! ollama_available; then
  if [[ "$OLLAMA_BASE_URL" != "http://$OLLAMA_HOST" ]]; then
    printf 'Ollama non risponde su %s.\n' "$OLLAMA_BASE_URL" >&2
    exit 1
  fi
  printf 'Avvio di Ollama su %s...\n' "$OLLAMA_BASE_URL"
  "$project_dir/servizi/gwen3.5-9B/run-ollama.sh" --serve &
  ollama_pid=$!
  for ((attempt=0; attempt<30; attempt++)); do
    if ollama_available || ! kill -0 "$ollama_pid" 2>/dev/null; then break; fi
    sleep 1
  done
fi

if ! ollama_available; then
  printf 'Ollama non risponde su %s.\n' "$OLLAMA_BASE_URL" >&2
  exit 1
fi
printf 'Ollama disponibile su %s.\n' "$OLLAMA_BASE_URL"

if [[ "$SEARXNG_BASE_URL" == "http://127.0.0.1:${SEARXNG_PORT:-8080}" ]]; then
  "$project_dir/servizi/searxng/run.sh"
elif ! curl -fsS --max-time 5 "${SEARXNG_BASE_URL%/}/" >/dev/null; then
  printf 'SearXNG non risponde su %s.\n' "$SEARXNG_BASE_URL" >&2
  exit 1
fi

mkdir -p workspace/prototype

printf '%s\n' 'Avvio della console Atlante...'
if [[ -z "$ollama_pid" ]]; then
  exec bun run dev
fi
bun run dev
