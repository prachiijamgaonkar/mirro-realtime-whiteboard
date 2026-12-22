#!/usr/bin/env bash
# Pull the latest code and redeploy. Run on the server:  sudo bash /opt/mirro/deploy/update.sh
set -euo pipefail
cd "$(dirname "$0")/.."
git pull --ff-only
PROFILE=(); grep -q '^DOMAIN=.\+' deploy/prod.env && PROFILE=(--profile https)
docker compose --env-file deploy/prod.env "${PROFILE[@]}" up -d --build
docker compose --env-file deploy/prod.env restart web   # nginx resolves backend addresses at start-up
docker compose --env-file deploy/prod.env "${PROFILE[@]}" ps --format '  {{.Service}}: {{.State}}'
