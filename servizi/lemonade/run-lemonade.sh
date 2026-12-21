#!/usr/bin/env bash
set -euo pipefail

if [[ ${1:-} == --help ]]; then
  echo 'Uso: run-lemonade.sh [prompt]. Senza prompt apre la chat interattiva.'
  echo 'QUANT seleziona la quantizzazione (predefinita Q4_K_M).'
  exit 0
fi

if ! command -v lemonade >/dev/null; then
  echo 'Installa Lemonade Server da https://lemonade-server.ai/ e rilancia lo script.' >&2
  exit 1
fi

model='user.Qwen3.5-9B-abliterated'
checkpoint="Abiray/Qwen3.5-9B-abliterated-GGUF:${QUANT:-Q4_K_M}"
backend='cuda'
device='CUDA0'

echo '--- Hardware ---'
if command -v nvidia-smi >/dev/null; then
  nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader || true
else
  echo 'nvidia-smi non trovato: verifica driver NVIDIA e GPU.' >&2
fi
if command -v lscpu >/dev/null; then
  lscpu | awk -F: '/^Model name/ {gsub(/^[ \t]+/, "", $2); print "CPU: " $2; exit}'
fi
echo "Modello: $model"
echo "Checkpoint: $checkpoint"
echo "Backend: $backend (device $device)"

lemonade backends install "llamacpp:$backend"

# Lemonade mantiene la registrazione locale del modello; pull è idempotente e
# scarica il checkpoint solo quando non è già disponibile.
lemonade pull "$model" \
  --checkpoint main "$checkpoint" \
  --recipe llamacpp

lemonade load "$model" \
  --llamacpp "$backend" \
  --llamacpp-device "$device"

echo '--- Lemonade status ---'
lemonade status --json || true

if (($# == 0)); then
  exec lemonade chat "$model"
fi

prompt="$*"
echo "Prompt: $prompt"
printf '%s\n' "$prompt" | exec lemonade chat "$model" --no-stream
