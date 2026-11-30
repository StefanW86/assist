#!/usr/bin/env bash
# Prod-Build lokal + https-Quick-Tunnel (iPhone braucht https fuer Mikrofon und Secure-Cookie).
# `scripts/preview.sh` startet, `scripts/preview.sh stop` raeumt ab.
set -euo pipefail
cd "$(dirname "$0")/.."

PREVIEW="${PREVIEW_PORT:-3215}"
TUNNEL=assist-preview-tunnel
PIDFILE=data-preview/preview.pid

stop() {
  if [ -f "$PIDFILE" ]; then
    kill "$(head -n1 "$PIDFILE")" 2>/dev/null || true
    rm -f "$PIDFILE"
  fi
  docker rm -f "$TUNNEL" >/dev/null 2>&1 || true
}

if [ "${1:-}" = stop ]; then
  stop
  exit 0
fi

if [ ! -f .env.preview ]; then
  echo ".env.preview fehlt – aus ~/assist/.env kopieren und SETTINGS_KEY neu erzeugen" >&2
  exit 1
fi

stop
mkdir -p data-preview
if [ ! -f dist/index.html ] || [ -n "$(find web index.html vite.config.ts -newer dist/index.html -print -quit)" ]; then
  npm run build >/dev/null
fi

(set -a; . ./.env.preview; NODE_ENV=production PORT="$PREVIEW" DATA_DIR=./data-preview; set +a; exec node server/index.ts) >data-preview/server.log 2>&1 &
{ echo "$!"; echo "$TUNNEL"; } >"$PIDFILE"
for _ in $(seq 1 30); do
  curl -s -o /dev/null "http://localhost:$PREVIEW/" && break
  sleep 1
done

docker run --rm -d --name "$TUNNEL" --network host cloudflare/cloudflared:latest \
  tunnel --no-autoupdate --url "http://localhost:$PREVIEW" >/dev/null
for _ in $(seq 1 60); do
  url=$(docker logs "$TUNNEL" 2>&1 | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | head -n1 || true)
  [ -n "$url" ] && { echo "$url"; exit 0; }
  sleep 1
done
echo "Keine Tunnel-URL erhalten" >&2
stop
exit 1
