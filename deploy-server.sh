#!/usr/bin/env bash
set -euo pipefail
service="${1:-${SERVICE_NAME:-neural}}"
if [[ ! "$service" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]]; then
  echo 'Nome del servizio non valido.' >&2
  exit 2
fi
printf -v controller '%q' "${REMOTE_FRONT_CONTROLLER:-/home/andrea/podmans/front-controller}"
ssh -- "${DEPLOY_HOST:-server}" "cd $controller && ./update-service.sh $service"
