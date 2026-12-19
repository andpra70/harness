#!/bin/sh
set -eu

ollama serve &
ollama_pid=$!
trap 'kill "$ollama_pid" 2>/dev/null || true' EXIT INT TERM

until curl -fsS "$OLLAMA_BASE_URL/api/tags" >/dev/null; do
  echo 'Attendo Ollama...'
  sleep 2
done

if ! curl -fsS "$OLLAMA_BASE_URL/api/tags" | node -e '
  let input = ""; process.stdin.on("data", (part) => input += part)
  process.stdin.on("end", () => process.exit(JSON.parse(input).models?.some((model) => model.name === "llama3.2") ? 0 : 1))
'; then
  echo 'Scarico il modello predefinito llama3.2...'
  ollama pull llama3.2
fi

bun run terminal:prepare
bun run build
exec bun x vite preview --host 0.0.0.0 --port 8080 --strictPort
