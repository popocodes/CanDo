#!/usr/bin/env bash
# CanDo! server installer for a fresh Ubuntu/Debian server (22.04+ / Debian 12+).
# Installs Node.js 22, the CanDo! server (SQLite, as is), Caddy for free automatic HTTPS,
# a background service that restarts by itself, and daily database backups.
#
#   Usage (on the server, from the CanDo folder):  sudo bash deploy/install.sh candostar.com
#   Run it again any time to update the server to the code in this folder. Data is kept.
set -euo pipefail

DOMAIN="${1:-candostar.com}"
SRC="$(cd "$(dirname "$0")/.." && pwd)"
APP=/opt/cando
DATA=/var/lib/cando
PORT=3000

[ "$(id -u)" = 0 ] || { echo "Please run with sudo: sudo bash deploy/install.sh $DOMAIN"; exit 1; }
say() { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }

say "Installing system packages"
apt-get update -y
apt-get install -y curl ca-certificates gnupg rsync sqlite3 debian-keyring debian-archive-keyring apt-transport-https

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  say "Installing Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if ! command -v caddy >/dev/null; then
  say "Installing Caddy (HTTPS)"
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi

say "Copying the CanDo! server to $APP"
id cando >/dev/null 2>&1 || useradd --system --home "$APP" --shell /usr/sbin/nologin cando
mkdir -p "$APP" "$DATA/backups" "$DATA/uploads"
rsync -a --delete \
  --exclude node_modules --exclude android --exclude www --exclude .git --exclude '*.apk' --exclude '*.zip' \
  --exclude '*.log' --exclude 'cando.db*' --exclude .env --exclude 'public/uploads' --exclude '*.bak-*' \
  "$SRC/" "$APP/"
# photos live with the data, so updates never touch them
ln -sfn "$DATA/uploads" "$APP/public/uploads"

# first install: bring over an existing database and photos, if this folder has them
if [ ! -f "$DATA/cando.db" ] && [ -f "$SRC/cando.db" ]; then
  say "Importing the existing database"
  sqlite3 "$SRC/cando.db" ".backup '$DATA/cando.db'"
  [ -d "$SRC/public/uploads" ] && rsync -a "$SRC/public/uploads/" "$DATA/uploads/"
fi

if [ ! -f "$APP/.env" ]; then
  if [ -f "$SRC/.env" ]; then cp "$SRC/.env" "$APP/.env"; else cp "$APP/.env.example" "$APP/.env"; fi
fi
sed -i "s|^PUBLIC_URL=.*|PUBLIC_URL=https://$DOMAIN|" "$APP/.env"
chmod 600 "$APP/.env"
[ -f "$APP/firebase-service-account.json" ] && chmod 600 "$APP/firebase-service-account.json" || true

say "Installing server packages"
cd "$APP" && npm ci --omit=dev --no-audit --no-fund 2>/dev/null || npm install --omit=dev --no-audit --no-fund
chown -R cando:cando "$APP" "$DATA"

say "Setting up the background service"
cat > /etc/systemd/system/cando.service <<UNIT
[Unit]
Description=CanDo! server
After=network-online.target
Wants=network-online.target

[Service]
User=cando
WorkingDirectory=$APP
Environment=NODE_ENV=production HOST=127.0.0.1 PORT=$PORT CANDO_DB=$DATA/cando.db
ExecStart=/usr/bin/node server/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable cando >/dev/null
systemctl restart cando

say "Setting up HTTPS for $DOMAIN"
cat > /etc/caddy/Caddyfile <<CADDY
$DOMAIN {
	encode gzip
	reverse_proxy 127.0.0.1:$PORT {
		flush_interval -1
	}
}
www.$DOMAIN {
	redir https://$DOMAIN{uri} permanent
}
CADDY
systemctl reload caddy || systemctl restart caddy

say "Daily database backup (kept 14 days)"
cat > /etc/cron.daily/cando-backup <<CRON
#!/bin/sh
sqlite3 $DATA/cando.db ".backup '$DATA/backups/cando-\$(date +%F).db'"
mkdir -p $DATA/backups/families
for f in $DATA/families.db $DATA/families/*.db; do [ -f "\$f" ] && sqlite3 "\$f" ".backup '$DATA/backups/families/\$(basename \$f .db)-\$(date +%F).db'"; done
find $DATA/backups/families -name '*.db' -mtime +14 -delete
find $DATA/backups -name 'cando-*.db' -mtime +14 -delete
CRON
chmod +x /etc/cron.daily/cando-backup

sleep 2
if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/"; then
  say "Done! CanDo! is running."
else
  say "The service did not answer yet. Check: journalctl -u cando -n 50"
fi
cat <<INFO

  Website / app server : https://$DOMAIN   (HTTPS starts once the domain points to this server)
  Settings (email etc.): $APP/.env   then: sudo systemctl restart cando
  Database             : $DATA/cando.db   (backups in $DATA/backups)
  Logs                 : journalctl -u cando -f
INFO
