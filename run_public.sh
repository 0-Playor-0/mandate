#!/usr/bin/env bash
# Run Mandate on this Mac and expose it through a Cloudflare quick tunnel.
#   ./run_public.sh           start the app (1 uvicorn worker) + tunnel, print the public URL
#   ./run_public.sh --build   rebuild the frontend first
# Ctrl-C stops both. The Mac is kept awake while this runs (caffeinate).
# Quick-tunnel URLs are random and change on every start.
set -euo pipefail
cd "$(dirname "$0")"

PORT="${PORT:-8000}"
LOGDIR="${TMPDIR:-/tmp}/mandate"
mkdir -p "$LOGDIR"
APP_LOG="$LOGDIR/app.log"
TUNNEL_LOG="$LOGDIR/tunnel.log"
URL_FILE="$LOGDIR/public_url.txt"

command -v cloudflared >/dev/null || { echo "cloudflared not found: brew install cloudflared"; exit 1; }
[ -x backend/.venv/bin/uvicorn ] || { echo "backend venv missing: see README 'Run locally'"; exit 1; }
[ -f .env ] || echo "warning: no .env, so Delta key and Gemini are off (app still runs on public data + templates)"
if lsof -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "port $PORT is already in use (another Mandate running?)"; exit 1
fi

if [ "${1:-}" = "--build" ] || [ ! -f frontend/dist/index.html ]; then
  echo "building frontend…"
  (cd frontend && { [ -d node_modules ] || npm ci --silent; } && npm run build >/dev/null)
fi

APP_PID="" TUNNEL_PID="" AWAKE_PID=""
cleanup() {
  for pid in $TUNNEL_PID $APP_PID $AWAKE_PID; do kill "$pid" 2>/dev/null || true; done
  rm -f "$URL_FILE"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

(cd backend && exec .venv/bin/uvicorn main:app --host 127.0.0.1 --port "$PORT" --workers 1) >"$APP_LOG" 2>&1 &
APP_PID=$!
for _ in $(seq 1 60); do
  curl -fs "http://127.0.0.1:$PORT/api/hello" >/dev/null && break
  kill -0 "$APP_PID" 2>/dev/null || { echo "app failed to start; see $APP_LOG"; exit 1; }
  sleep 0.5
done
echo "app up on http://127.0.0.1:$PORT"

cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:$PORT" >"$TUNNEL_LOG" 2>&1 &
TUNNEL_PID=$!
URL=""
for _ in $(seq 1 60); do
  URL=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' "$TUNNEL_LOG" | head -1 || true)
  [ -n "$URL" ] && break
  kill -0 "$TUNNEL_PID" 2>/dev/null || { echo "tunnel failed; see $TUNNEL_LOG"; exit 1; }
  sleep 1
done
[ -n "$URL" ] || { echo "no tunnel URL after 60 s; see $TUNNEL_LOG"; exit 1; }
echo "$URL" >"$URL_FILE"

caffeinate -dims -w "$APP_PID" &
AWAKE_PID=$!

echo
echo "  Public URL: $URL"
echo "  Logs: $APP_LOG, $TUNNEL_LOG   (Ctrl-C to stop)"
echo

# Stay up while both run; stop everything if either dies.
while kill -0 "$APP_PID" 2>/dev/null && kill -0 "$TUNNEL_PID" 2>/dev/null; do sleep 5; done
echo "app or tunnel stopped; shutting down"
exit 1
