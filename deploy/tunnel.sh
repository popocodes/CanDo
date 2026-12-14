#!/usr/bin/env bash
# Puts this computer's CanDo! server on https://candostar.com through a Cloudflare Tunnel (no ports to open).
# Does not touch ~/.cloudflared (another site uses it). Needs the tunnel token from Cloudflare, see DEPLOY.md.
#   bash deploy/tunnel.sh start <token>   first time (the token is saved in ~/.config/cando/, private)
#   bash deploy/tunnel.sh start           later (e.g. after a reboot)
#   bash deploy/tunnel.sh stop | status
set -euo pipefail
DIR="$HOME/.config/cando"; TOKEN_FILE="$DIR/tunnel-token"; LOG="$DIR/tunnel.log"; PIDF="$DIR/tunnel.pid"
mine() { [ -f "$PIDF" ] && kill -0 "$(cat "$PIDF")" 2>/dev/null; }
mkdir -p "$DIR"; chmod 700 "$DIR"
case "${1:-status}" in
  start)
    if [ -n "${2:-}" ]; then (umask 077; printf '%s' "$2" > "$TOKEN_FILE"); fi
    [ -s "$TOKEN_FILE" ] || { echo "No token yet. Run: bash deploy/tunnel.sh start <token>"; exit 1; }
    mine && kill "$(cat "$PIDF")" 2>/dev/null || true
    TUNNEL_TOKEN="$(cat "$TOKEN_FILE")" setsid nohup cloudflared tunnel --no-autoupdate run >> "$LOG" 2>&1 < /dev/null &
    echo $! > "$PIDF"
    sleep 6; tail -n 3 "$LOG" | cut -c1-160
    curl -fsS -o /dev/null -w "https://candostar.com answers: HTTP %{http_code}\n" --max-time 15 https://candostar.com/ || echo "Not answering yet (DNS can take a few minutes)."
    ;;
  stop) if mine; then kill "$(cat "$PIDF")" && echo stopped; else echo "not running"; fi ;;
  *) if mine; then echo "running (pid $(cat "$PIDF"))"; else echo "not running"; fi ;;
esac
