#!/usr/bin/env bash
set -euo pipefail

if [[ ${1:-} == --help ]]; then
  echo 'Uso: run-pi-web.sh [opzioni pi-web]'
  echo 'Avvia il coding agent Pi Web nel browser locale.'
  exit 0
fi

if ! command -v node >/dev/null; then
  echo 'Node.js non trovato. Installa Node.js 22.19.0 o superiore.' >&2
  exit 1
fi

if ! command -v npx >/dev/null; then
  echo 'npx non trovato. Installa Node.js 22.19.0 o superiore.' >&2
  exit 1
fi

node_version="$(node -p 'process.versions.node')"
if ! node --eval '
  const [major, minor] = process.versions.node.split(".").map(Number)
  process.exit(major > 22 || (major === 22 && minor >= 19) ? 0 : 1)
'; then
  echo "Node.js $node_version rilevato: Pi Web richiede Node.js 22.19.0 o superiore." >&2
  exit 1
fi

export PI_WEB_ALLOWED_HOSTS="${PI_WEB_ALLOWED_HOSTS:-belle.iliadboxos.it}"

exec npx --yes @agegr/pi-web@latest "$@" \
  --hostname 0.0.0.0
