#!/bin/sh
set -eu

: "${MCP_AUTH_TOKEN:?MCP_AUTH_TOKEN is required}"
: "${PARTICIPANT_ALLOWED_ORIGINS:?PARTICIPANT_ALLOWED_ORIGINS is required}"
: "${INTERNAL_BROADCAST_TOKEN:?INTERNAL_BROADCAST_TOKEN is required}"

if [ "${PARTICIPANTS_MODE_ENABLED:-}" != "true" ]; then
  echo "PARTICIPANTS_MODE_ENABLED=true is required" >&2
  exit 1
fi

install -d -o node -g node /data /data/projects /home/node/.claude /home/node/.codex
chown -R node:node /data /home/node/.claude /home/node/.codex /home/node/.npm

pids=""
start() {
  "$@" &
  pids="$pids $!"
}

stop() {
  trap - INT TERM EXIT
  [ -n "$pids" ] && kill -TERM $pids 2>/dev/null || true
  wait $pids 2>/dev/null || true
}
trap stop INT TERM EXIT

start gosu node npx tsx packages/api/src/index.ts
start gosu node npx tsx packages/agent/src/index.ts
start gosu node npx tsx packages/mcp/src/index.ts
start nginx -g "daemon off;"

while :; do
  for pid in $pids; do
    kill -0 "$pid" 2>/dev/null || exit 1
  done
  sleep 1
done
