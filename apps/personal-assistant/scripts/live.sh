#!/usr/bin/env bash
# CueCloud addition (CueCard-AI/eve fork, branch pa-pilot): personal-assistant pilot. Not part of upstream eve.
# Live end-to-end run: Postgres world + app + ngrok + Twilio SmsUrl, one status line per component.
#
#   LIVE_ENV_DIR=/path/to/dir NGROK_DOMAIN=<name>.ngrok-free.dev bash scripts/live.sh [--dry-run]
#
# LIVE_ENV_DIR holds files (any names, KEY=VALUE lines) that define: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN,
# TWILIO_FROM_NUMBER, MODEL_API_KEY, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, PA_ALLOWED_PHONES.
# Values are never printed. --dry-run prints the plan and touches nothing.
set -euo pipefail

DRY=0
for a in "$@"; do
  case "$a" in
    --dry-run) DRY=1 ;;
    -h|--help) sed -n 2,9p "$0"; exit 0 ;;
    *) echo "unknown argument: $a" >&2; exit 2 ;;
  esac
done

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PG_NAME="${PA_LIVE_PG_NAME:-pa-eve-live-pg}"
PG_PORT="${PA_LIVE_PG_PORT:-54339}"
APP_PORT="${PA_LIVE_APP_PORT:-3100}"
REQUIRED_VARS="TWILIO_ACCOUNT_SID TWILIO_AUTH_TOKEN TWILIO_FROM_NUMBER MODEL_API_KEY GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET GOOGLE_REFRESH_TOKEN PA_ALLOWED_PHONES"
PNPM=(npx -y pnpm@12.21.0)

status() { printf '%-9s %-10s %s\n' "[$1]" "$2" "$3"; }

if [ "$DRY" = 1 ]; then
  echo "live.sh plan (dry run, nothing executed):"
  echo "  1. env       source every file in \$LIVE_ENV_DIR (set -a); require: $REQUIRED_VARS; also NGROK_DOMAIN"
  echo "  2. postgres  docker run -d --name $PG_NAME -p 127.0.0.1:$PG_PORT:5432 postgres:17-alpine (reuse if present); wait for pg_isready"
  echo "  3. bootstrap WORKFLOW_POSTGRES_URL=postgres://world:world@localhost:$PG_PORT/world  pnpm db:bootstrap"
  echo "  4. app       pnpm build; eve start --port $APP_PORT (TWILIO_PUBLIC_URL=https://\$NGROK_DOMAIN, WORKFLOW_POSTGRES_JOB_LOCK_STALE_SECONDS=30); wait for /eve/v1/health"
  echo "  5. ngrok     ngrok http --url=\$NGROK_DOMAIN $APP_PORT; wait for the local agent API to list the tunnel"
  echo "  6. twilio    look up the IncomingPhoneNumber of \$TWILIO_FROM_NUMBER; POST SmsUrl=https://\$NGROK_DOMAIN/eve/v1/twilio/messages (SmsMethod=POST)"
  echo "               credentials go through a curl -K config file (mode 600) in a mktemp -d dir, removed on exit; never on the command line"
  echo "  7. ready     text the Twilio number from an allowed phone; Ctrl-C stops app and ngrok (Postgres keeps running)"
  exit 0
fi

: "${LIVE_ENV_DIR:?LIVE_ENV_DIR must name a directory of env files}"
[ -d "$LIVE_ENV_DIR" ] || { echo "LIVE_ENV_DIR is not a directory" >&2; exit 2; }

TMP="$(mktemp -d)"
chmod 700 "$TMP"
APP_PID=""; NGROK_PID=""
cleanup() {
  [ -n "$NGROK_PID" ] && kill "$NGROK_PID" 2>/dev/null || true
  [ -n "$APP_PID" ] && kill "$APP_PID" 2>/dev/null || true
  rm -rf "$TMP"
}
trap cleanup EXIT INT TERM

# 1. env (values are sourced, never echoed)
set -a
for f in "$LIVE_ENV_DIR"/*; do
  [ -f "$f" ] || continue
  # shellcheck disable=SC1090
  . "$f"
done
set +a
: "${NGROK_DOMAIN:?NGROK_DOMAIN must be set, in LIVE_ENV_DIR or the environment (e.g. name.ngrok-free.dev)}"
missing=""
for v in $REQUIRED_VARS; do
  [ -n "${!v:-}" ] || missing="$missing $v"
done
if [ -n "$missing" ]; then status FAIL env "missing:$missing"; exit 1; fi
status ok env "all required variables present ($(echo "$REQUIRED_VARS" | wc -w | tr -d ' ') names, values hidden)"

export WORKFLOW_POSTGRES_URL="postgres://world:world@localhost:$PG_PORT/world"
export TWILIO_PUBLIC_URL="https://$NGROK_DOMAIN"
# A crashed process leaves its job locked; release it after 30 s so the booking resumes on restart.
export WORKFLOW_POSTGRES_JOB_LOCK_STALE_SECONDS="${WORKFLOW_POSTGRES_JOB_LOCK_STALE_SECONDS:-30}"

# 2. postgres
if docker ps --format '{{.Names}}' | grep -Fxq "$PG_NAME"; then
  status ok postgres "container $PG_NAME already running on 127.0.0.1:$PG_PORT"
else
  if docker ps -a --format '{{.Names}}' | grep -Fxq "$PG_NAME"; then docker start "$PG_NAME" >/dev/null
  else docker run -d --name "$PG_NAME" -e POSTGRES_USER=world -e POSTGRES_PASSWORD=world -e POSTGRES_DB=world \
         -p "127.0.0.1:$PG_PORT:5432" postgres:17-alpine >/dev/null
  fi
  for _ in $(seq 1 30); do docker exec "$PG_NAME" pg_isready -U world >/dev/null 2>&1 && break; sleep 1; done
  docker exec "$PG_NAME" pg_isready -U world >/dev/null 2>&1 || { status FAIL postgres "not ready after 30 s"; exit 1; }
  status ok postgres "container $PG_NAME on 127.0.0.1:$PG_PORT"
fi

# 3. bootstrap + 4. app
cd "$APP_DIR"
"${PNPM[@]}" db:bootstrap >"$TMP/bootstrap.log" 2>&1 || { status FAIL bootstrap "see $TMP/bootstrap.log"; tail -n 20 "$TMP/bootstrap.log"; exit 1; }
status ok bootstrap "world schema ready"
"${PNPM[@]}" build >"$TMP/build.log" 2>&1 || { status FAIL build "see $TMP/build.log"; tail -n 20 "$TMP/build.log"; exit 1; }
PORT="$APP_PORT" ./node_modules/.bin/eve start --port "$APP_PORT" --host 127.0.0.1 >"$TMP/app.log" 2>&1 &
APP_PID=$!
for _ in $(seq 1 60); do curl -fsS "http://127.0.0.1:$APP_PORT/eve/v1/health" >/dev/null 2>&1 && break; sleep 1; done
curl -fsS "http://127.0.0.1:$APP_PORT/eve/v1/health" >/dev/null 2>&1 || { status FAIL app "no health after 60 s; log: $TMP/app.log"; tail -n 20 "$TMP/app.log"; exit 1; }
status ok app "listening on 127.0.0.1:$APP_PORT (log $TMP/app.log)"

# 5. ngrok
ngrok http --url="$NGROK_DOMAIN" "$APP_PORT" --log=stdout >"$TMP/ngrok.log" 2>&1 &
NGROK_PID=$!
for _ in $(seq 1 30); do curl -fsS "http://127.0.0.1:4040/api/tunnels" 2>/dev/null | grep -q "$NGROK_DOMAIN" && break; sleep 1; done
curl -fsS "http://127.0.0.1:4040/api/tunnels" 2>/dev/null | grep -q "$NGROK_DOMAIN" \
  || { status FAIL ngrok "tunnel for $NGROK_DOMAIN not listed after 30 s; log: $TMP/ngrok.log"; exit 1; }
status ok ngrok "https://$NGROK_DOMAIN -> 127.0.0.1:$APP_PORT"

# 6. Twilio SmsUrl via REST; credentials only in a mode-600 curl config inside $TMP (removed on exit)
CURLCFG="$TMP/twilio.curlrc"
( umask 077; printf 'user = "%s:%s"\n' "$TWILIO_ACCOUNT_SID" "$TWILIO_AUTH_TOKEN" >"$CURLCFG" )
chmod 600 "$CURLCFG"
API="https://api.twilio.com/2010-04-01/Accounts/$TWILIO_ACCOUNT_SID"
PN_SID="$(curl -fsS -K "$CURLCFG" -G --data-urlencode "PhoneNumber=$TWILIO_FROM_NUMBER" "$API/IncomingPhoneNumbers.json" \
  | python3 -I -c 'import json,sys; r=json.load(sys.stdin).get("incoming_phone_numbers",[]); print(r[0]["sid"] if r else "")')" \
  || { status FAIL twilio "number lookup failed"; exit 1; }
[ -n "$PN_SID" ] || { status FAIL twilio "no IncomingPhoneNumber matches TWILIO_FROM_NUMBER"; exit 1; }
curl -fsS -K "$CURLCFG" -X POST --data-urlencode "SmsUrl=$TWILIO_PUBLIC_URL/eve/v1/twilio/messages" --data-urlencode "SmsMethod=POST" \
  "$API/IncomingPhoneNumbers/$PN_SID.json" >/dev/null || { status FAIL twilio "SmsUrl update failed"; exit 1; }
status ok twilio "SmsUrl of $PN_SID -> $TWILIO_PUBLIC_URL/eve/v1/twilio/messages"
rm -f "$CURLCFG"

status ready live "text the Twilio number from an allowed phone; Ctrl-C to stop (Postgres keeps running)"
wait "$APP_PID"
