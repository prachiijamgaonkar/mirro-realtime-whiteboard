#!/usr/bin/env bash
# One-shot setup for a fresh Ubuntu 22.04/24.04 server. Run as root (or with sudo):
#   sudo bash setup-server.sh [domain]
# With a domain (e.g. mirro.example.com, or 1-2-3-4.nip.io) it also sets up automatic HTTPS.
# It never prints or stores your API key anywhere except deploy/prod.env on this server.
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/prachiijamgaonkar/mirro-realtime-whiteboard.git}"
BRANCH="${BRANCH:-development}"
APP_DIR="${APP_DIR:-/opt/mirro}"
DOMAIN="${1:-}"

[ "$(id -u)" -eq 0 ] || { echo "run as root: sudo bash $0 [domain]"; exit 1; }
echo "==> Installing Docker, git and tools (Ubuntu packages)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y docker.io docker-compose-v2 git openssl curl ca-certificates
systemctl enable --now docker

# small servers: add swap so the image build does not run out of memory
if [ "$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)" -lt 3500 ] && ! swapon --show | grep -q .; then
  echo "==> Low memory detected: adding a 2 GB swap file"
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# host firewall (only if ufw is active)
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  ufw allow 22/tcp; ufw allow 80/tcp; ufw allow 443/tcp
fi

echo "==> Fetching the code ($BRANCH)"
if [ -d "$APP_DIR/.git" ]; then git -C "$APP_DIR" fetch origin && git -C "$APP_DIR" checkout "$BRANCH" && git -C "$APP_DIR" pull --ff-only origin "$BRANCH"
else git clone --branch "$BRANCH" "$REPO_URL" "$APP_DIR"; fi
cd "$APP_DIR"

ENVF=deploy/prod.env
if [ ! -f "$ENVF" ]; then
  echo "==> Creating $ENVF with fresh random secrets"
  { echo "JWT_SECRET=$(openssl rand -hex 32)"
    echo "INTERNAL_KEY=$(openssl rand -hex 32)"
    echo "POSTGRES_PASSWORD=$(openssl rand -hex 16)"
    echo "ENABLE_EVAL=1"
    echo "AI_MODEL=claude-sonnet-5-5"
    echo "ANTHROPIC_API_KEY="; } > "$ENVF"
  chmod 600 "$ENVF"
fi
if ! grep -qE '^(ANTHROPIC|GEMINI)_API_KEY=.+' "$ENVF"; then
  read -r -s -p "Model API key, Anthropic or Gemini (Enter to skip; AI runs in offline heuristic mode without it): " KEY || true; echo
  if [ -n "${KEY:-}" ]; then
    case "$KEY" in sk-ant-*) NAME=ANTHROPIC_API_KEY ;; *) NAME=GEMINI_API_KEY ;; esac
    sed -i "/^${NAME}=/d" "$ENVF"; echo "${NAME}=${KEY}" >> "$ENVF"
  fi
fi

PROFILE=()
sed -i '/^DOMAIN=/d;/^WEB_PORT=/d;/^WEB_BIND=/d' "$ENVF"
if [ -n "$DOMAIN" ]; then
  { echo "DOMAIN=$DOMAIN"; echo "WEB_PORT=8081"; echo "WEB_BIND=127.0.0.1"; } >> "$ENVF"   # Caddy takes 80/443
  PROFILE=(--profile https)
else
  echo "WEB_PORT=80" >> "$ENVF"
fi

echo "==> Building and starting the stack (first build takes a few minutes)"
docker compose --env-file "$ENVF" "${PROFILE[@]}" up -d --build

echo "==> Waiting for the app"
URL="http://localhost:$([ -n "$DOMAIN" ] && echo 8081 || echo 80)"
for i in $(seq 1 60); do curl -fs "$URL/health" >/dev/null 2>&1 && break; sleep 2; done
curl -fs "$URL/health" >/dev/null || { echo "app did not become healthy; run: docker compose --env-file $ENVF logs"; exit 1; }
if grep -q '^ENABLE_EVAL=1' "$ENVF"; then
  curl -fs -X POST "$URL/api/eval/session" | grep -q board_id && echo "eval hooks: OK" || echo "eval hooks: FAILED"
fi
docker compose --env-file "$ENVF" "${PROFILE[@]}" ps --format '  {{.Service}}: {{.State}}'
PUB="$(curl -fs https://api.ipify.org || echo '<server-ip>')"
echo
echo "Done. Open:  $([ -n "$DOMAIN" ] && echo "https://$DOMAIN" || echo "http://$PUB")"
