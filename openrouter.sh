#!/usr/bin/env bash
set -euo pipefail

. .env

if [[ -z "${OPENROUTER_API_KEY:-}" ]]; then
  printf 'Imposta OPENROUTER_API_KEY con la chiave creata su https://openrouter.ai/keys\n' >&2
  exit 1
fi

if [[ $# -eq 0 ]]; then
  printf 'Uso: ./openrouter.sh "richiesta"\n' >&2
  exit 2
fi

task="$*"
payload="$(MODEL='thinkingmachines/inkling-2-small:free' TASK="$task" node --input-type=module -e '
  const { MODEL, TASK } = process.env
  process.stdout.write(JSON.stringify({
    model: MODEL,
    messages: [{ role: "user", content: TASK }],
  }))
')"

curl --fail-with-body --silent --show-error \
  https://openrouter.ai/api/v1/chat/completions \
  -H "Authorization: Bearer ${OPENROUTER_API_KEY}" \
  -H 'Content-Type: application/json' \
  -H 'HTTP-Referer: http://localhost' \
  -H 'X-Title: Atlante' \
  --data "$payload" |
  node --input-type=module -e '
    let input = ""
    for await (const chunk of process.stdin) input += chunk
    const response = JSON.parse(input)
    if (response.error) throw new Error(response.error.message || JSON.stringify(response.error))
    const content = response.choices?.[0]?.message?.content
    if (typeof content !== "string") throw new Error("OpenRouter non ha restituito testo")
    process.stdout.write(content + "\n")
  '
