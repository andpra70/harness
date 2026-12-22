#!/usr/bin/env bash
set -euo pipefail

if [[ ${1:-} == --help ]]; then
  echo 'Uso: run-ollama.sh [prompt]. Senza prompt apre la chat interattiva.'
  echo 'Usa --serve per avviare solo il servizio Ollama.'
  echo 'QUANT seleziona la quantizzazione (predefinita Q4_K_M).'
  exit 0
fi

export OLLAMA_HOST="${OLLAMA_HOST:-127.0.0.1:11434}"
model="hf.co/Abiray/Qwen3.5-9B-abliterated-GGUF:${QUANT:-Q4_K_M}"
if ! command -v ollama >/dev/null; then
  echo 'Installa Ollama da https://ollama.com/download e rilancia lo script.' >&2
  exit 1
fi

if [[ ${1:-} == --serve ]]; then
  exec ollama serve
fi

if ! ollama list >/dev/null 2>&1; then
  ollama serve &
  server_pid=$!
  trap 'kill "$server_pid" 2>/dev/null || true' EXIT
  for ((attempt=0; attempt<40; attempt++)); do
    if ollama list >/dev/null 2>&1; then break; fi
    sleep 0.25
  done
  ollama list >/dev/null
fi

ollama run "$model" "$@"
