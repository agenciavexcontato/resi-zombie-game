#!/bin/bash
# Runs on the instance every 30 seconds and switches it off once nobody has played for a while.
# An instance that is off costs nothing but its disk and address; opening multiplayer wakes it.
set -uo pipefail

LIMIT=${IDLE_LIMIT:-300}                # seconds without players
BROKEN_LIMIT=${BROKEN_LIMIT:-900}       # seconds without an answer: do not pay for a server that cannot start
HEALTH=${HEALTH_URL:-http://127.0.0.1:8080/health}
STAMP=${STAMP_FILE:-/run/resi-last-answer}
POWEROFF=${POWEROFF_COMMAND:-systemctl poweroff}

now=$(cut -d. -f1 /proc/uptime)
[ -f "$STAMP" ] || echo "$now" > "$STAMP"

if idle=$(curl -sf --max-time 5 "$HEALTH" | jq -er '.idle'); then
  echo "$now" > "$STAMP"
  if [ "$idle" -ge "$LIMIT" ]; then echo "Nobody has played for $idle s, switching off"; $POWEROFF; fi
elif [ $((now - $(cat "$STAMP"))) -ge "$BROKEN_LIMIT" ]; then
  echo "The game server has not answered for $BROKEN_LIMIT s, switching off"; $POWEROFF
fi
