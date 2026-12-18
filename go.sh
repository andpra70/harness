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

if command -v curl >/dev/null 2>&1; then
  if curl -fsS --max-time 2 http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
    printf '%s\n' 'Ollama rilevato su http://127.0.0.1:11434.'
  else
    printf '%s\n' 'Avviso: Ollama non risponde su http://127.0.0.1:11434.' >&2
    printf '%s\n' 'La chat richiede Ollama; editor e terminale sono disponibili comunque.' >&2
  fi
fi

mkdir -p workspace/prototype

printf '%s\n' 'Avvio della console Atlante...'
exec bun run dev
