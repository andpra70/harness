#!/usr/bin/env bash
set -euo pipefail

agent_dir='/home/node/.pi/agent'
mkdir -p "$agent_dir"

cat > "$agent_dir/models.json" <<EOF
{
  "providers": {
    "lemonade": {
      "baseUrl": "${LEMONADE_BASE_URL:-http://host.docker.internal:13305/v1}",
      "api": "openai-completions",
      "apiKey": "${LEMONADE_API_KEY:-lemonade}",
      "compat": {
        "supportsDeveloperRole": false,
        "supportsReasoningEffort": false
      },
      "models": [
        {
          "id": "${LEMONADE_MODEL:-user.Qwen3.5-9B-abliterated}",
          "name": "Qwen3.5 9B Lemonade",
          "contextWindow": 32768,
          "maxOutputTokens": 8192
        }
      ]
    }
  }
}
EOF

exec npx --yes @agegr/pi-web@latest "$@"
