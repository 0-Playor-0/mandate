#!/usr/bin/env bash
# Run Mandate on this Mac at a fixed public address, through an ngrok static domain.
#   ./run_ngrok.sh           start the app (1 uvicorn worker) and the tunnel
#   ./run_ngrok.sh --build   rebuild the frontend first
# If the app or the tunnel exits, it is restarted after 3 s on the same address.
# Ctrl-C stops both. The Mac is kept awake while this runs (caffeinate).
# Needs `ngrok config add-authtoken …` once; the token never goes in this repo.
set -uo pipefail
cd "$(dirname "$0")" || exit 1

DOMAIN="${NGROK_DOMAIN:-reunion-shriek-sapling.ngrok-free.dev}"
PORT=8000
BACKOFF_S=3
LOGDIR="${TMPDIR:-/tmp}"; LOGDIR="${LOGDIR%/}/mandate"
mkdir -p "$LOGDIR"
APP_LOG="$LOGDIR/app.log"
TUNNEL_LOG="$LOGDIR/ngrok.log"

command -v ngrok >/dev/null || { echo "ngrok not found: brew install ngrok"; exit 1; }
ngrok config check >/dev/null 2>&1 || { echo "ngrok is not set up: run 'ngrok config add-authtoken …' first"; exit 1; }
[ -x backend/.venv/bin/uvicorn ] || { echo "backend venv missing: see README 'Run locally'"; exit 1; }
[ -f .env ] || echo "warning: no .env, so Delta key and Gemini are off (app still runs on public data + templates)"
if lsof -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "port $PORT is already in use (another Mandate running?)"; exit 1
fi

if [ "${1:-}" = "--build" ] || [ ! -f frontend/dist/index.html ]; then
  echo "building frontend…"
  (cd frontend && { [ -d node_modules ] || npm ci --silent; } && npm run build >"$LOGDIR/build.log" 2>&1) \
    || { echo "frontend build failed; see $LOGDIR/build.log"; exit 1; }
fi

# keep_up NAME LOG COMMAND…: run the command, and start it again whenever it exits.
keep_up() {
  local name=$1 log=$2 child="" code
  shift 2
  trap 'kill "$child" 2>/dev/null; wait "$child" 2>/dev/null; exit 0' TERM
  : >"$log"
  while true; do
    "$@" >>"$log" 2>&1 &
    child=$!
    wait "$child"; code=$?
    echo "$(date '+%H:%M:%S') $name exited (code $code); restarting in $BACKOFF_S s" | tee -a "$log"
    sleep "$BACKOFF_S" &
    child=$!
    wait "$child"
  done
}

APP_PID="" TUNNEL_PID="" AWAKE_PID=""
cleanup() {
  trap - EXIT INT TERM HUP
  kill $TUNNEL_PID $APP_PID $AWAKE_PID 2>/dev/null
  wait 2>/dev/null
  echo "stopped"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP

caffeinate -dims -w $$ &
AWAKE_PID=$!
keep_up app "$APP_LOG" backend/.venv/bin/uvicorn main:app --app-dir backend --host 127.0.0.1 --port "$PORT" --workers 1 --timeout-graceful-shutdown 3 &
APP_PID=$!
keep_up ngrok "$TUNNEL_LOG" ngrok http --url="$DOMAIN" --log=stdout "$PORT" &
TUNNEL_PID=$!

up() { curl -fs -m 5 -H 'ngrok-skip-browser-warning: 1' "$1/api/hello" 2>/dev/null | grep -q mandate; }
ready=""
for _ in $(seq 1 40); do
  up "https://$DOMAIN" && { ready=1; break; }
  sleep 1
done
echo
if [ -n "$ready" ]; then
  echo "  Public URL: https://$DOMAIN"
elif up "http://127.0.0.1:$PORT"; then
  echo "  The app is up on http://127.0.0.1:$PORT, but the public URL isn't yet. Still trying; see $TUNNEL_LOG"
else
  echo "  The app isn't up yet. Still trying; see $APP_LOG"
fi
echo "  Logs: $APP_LOG, $TUNNEL_LOG   (Ctrl-C to stop)"
echo

wait
