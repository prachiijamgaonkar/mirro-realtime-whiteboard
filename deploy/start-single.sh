#!/usr/bin/env bash
# Runs the whole app in one container. If any part stops, stop everything so the host restarts it cleanly.
set -euo pipefail

: "${DATABASE_URL:?set DATABASE_URL}" "${REDIS_URL:?set REDIS_URL}" "${JWT_SECRET:?set JWT_SECRET}" "${INTERNAL_KEY:?set INTERNAL_KEY}"
export PUBLIC_URL="${PUBLIC_URL:-${RENDER_EXTERNAL_URL:-}}"
export API_PORT=4000 SYNC_INTERNAL_URL=http://127.0.0.1:4001
# 2 also works (they share through Redis), but a small host spends its processor twice on every edit
SYNC_INSTANCES="${SYNC_INSTANCES:-1}"
SECOND=$([ "$SYNC_INSTANCES" = 2 ] && echo 4002 || echo 4001)

# same routing as the multi-container setup, pointed at this container
sed -e 's/server api:4000/server 127.0.0.1:4000/' \
    -e 's/server sync1:4001/server 127.0.0.1:4001/' \
    -e "s/server sync2:4001/server 127.0.0.1:${SECOND}/" \
    -e "s/listen 80;/listen ${PORT};/" nginx.conf > /etc/nginx/conf.d/mirro.conf

node migrate.mjs

NODE="node --max-old-space-size=${NODE_HEAP_MB:-96}"
$NODE api.mjs &
SYNC_PORT=4001 node --max-old-space-size="${SYNC_HEAP_MB:-128}" sync.mjs &
[ "$SYNC_INSTANCES" = 2 ] && { SYNC_PORT=4002 node --max-old-space-size="${SYNC_HEAP_MB:-128}" sync.mjs & }
$NODE worker.mjs &
nginx -g 'daemon off;' &

trap 'kill $(jobs -p) 2>/dev/null; exit 0' TERM INT
wait -n || true
echo "a process stopped; restarting the service" >&2
kill $(jobs -p) 2>/dev/null || true
exit 1
