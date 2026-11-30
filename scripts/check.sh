#!/usr/bin/env bash
# Typecheck, Vitest und Playwright (desktop, iphone) in einem Aufruf; Argumente gehen an Playwright.
set -euo pipefail
cd "$(dirname "$0")/.."

PW_PORT="${PW_PORT:-3213}"
NAME="assist-pw-$PW_PORT"
IMAGE=mcr.microsoft.com/playwright:v1.65.1-noble

if ! docker ps --format '{{.Names}}' | grep -qx "$NAME"; then
  docker run -d --rm --name "$NAME" --network host "$IMAGE" \
    npx -y playwright@1.65.1 run-server --port "$PW_PORT" --host 127.0.0.1 >/dev/null
  for _ in $(seq 1 60); do
    (exec 3<>"/dev/tcp/127.0.0.1/$PW_PORT") 2>/dev/null && break
    sleep 1
  done
fi
export PW_TEST_CONNECT_WS_ENDPOINT="ws://127.0.0.1:$PW_PORT/"

if [ ! -f dist/index.html ] || [ -n "$(find web index.html vite.config.ts -newer dist/index.html -print -quit)" ]; then
  npm run build >/dev/null
fi

npm run typecheck && npx vitest run && npx playwright test --max-failures=5 "$@"
