#!/usr/bin/env bash
# scripts/deploy/vps-setup.sh — install and start ERP POS on a fresh Ubuntu 22.04/24.04 VPS.
#
#   sudo bash scripts/deploy/vps-setup.sh shop.example.com you@example.com
#
# Run from the project folder (cloned or unpacked, e.g. /opt/erp-pos). It:
#   1. installs Node.js 22, MariaDB, Redis, Caddy (automatic HTTPS) and pm2
#   2. creates the database and a .env with fresh secrets (never overwrites .env)
#   3. installs packages, applies migrations, seeds the platform admin
#   4. builds, and starts the web app and the worker with pm2 (restart on reboot)
#   5. points Caddy at the app for https://<domain>
# The domain's A record must already point at this server. Safe to run again:
# existing .env, database and admin are kept; it rebuilds and restarts.
set -euo pipefail

DOMAIN="${1:-}"; EMAIL="${2:-}"
[ -n "$DOMAIN" ] || { echo "Usage: sudo bash scripts/deploy/vps-setup.sh <domain> [email]"; exit 2; }
[ "$(id -u)" -eq 0 ] || { echo "Run with sudo"; exit 2; }
APP_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
APP_USER="${SUDO_USER:-root}"
cd "$APP_DIR"
step() { printf '\n==> %s\n' "$*"; }

step "System packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates gnupg openssl git mariadb-server redis-server debian-keyring debian-archive-keyring apt-transport-https
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi
command -v pm2 >/dev/null || npm install -g pm2
systemctl enable --now mariadb redis-server

step "Firewall (SSH, HTTP, HTTPS only)"
if command -v ufw >/dev/null; then ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443 >/dev/null; ufw --force enable >/dev/null; fi

step "Database and .env"
rand() { openssl rand -hex 32; }
if [ ! -f .env ]; then
  DB_PASS="$(openssl rand -hex 16)"
  mariadb -e "CREATE DATABASE IF NOT EXISTS erp_pos CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    CREATE USER IF NOT EXISTS 'erp'@'localhost' IDENTIFIED BY '${DB_PASS}';
    ALTER USER 'erp'@'localhost' IDENTIFIED BY '${DB_PASS}';
    GRANT ALL PRIVILEGES ON erp_pos.* TO 'erp'@'localhost'; FLUSH PRIVILEGES;"
  ADMIN_PASS="Adm!n-$(openssl rand -hex 6)"
  umask 077
  cat > .env <<EOF
NODE_ENV=production
DATABASE_URL=mysql://erp:${DB_PASS}@127.0.0.1:3306/erp_pos
REDIS_URL=redis://127.0.0.1:6379
NEXT_PUBLIC_APP_URL=https://${DOMAIN}
HOSTNAME=127.0.0.1
PORT=3000
JWT_SECRET=$(rand)
APP_ENCRYPTION_KEY=$(rand)
BARCODE_SIGNING_KEY=$(rand)
CSRF_SECRET=$(rand)
CRON_API_TOKEN=$(rand)
WEBAUTHN_RP_ID=${DOMAIN}
WEBAUTHN_ORIGIN=https://${DOMAIN}
PROVIDER_MODE=live
TRUSTED_PROXY_CIDRS=127.0.0.1/32
PLATFORM_ADMIN_PASSWORD=${ADMIN_PASS}
EOF
  chown "$APP_USER" .env
  echo "Created .env (mode 600). Keep a copy of it somewhere safe: APP_ENCRYPTION_KEY cannot be changed later."
else
  echo ".env exists — kept as is."
fi
set -a; . ./.env; set +a

step "Packages, migrations, seed"
sudo -u "$APP_USER" npm ci --include=dev --no-audit --no-fund  # build, seed and worker need dev tools (tsx, prisma, typescript)
sudo -u "$APP_USER" --preserve-env npx --no-install prisma generate --schema=prisma/mariadb/schema.prisma
sudo -u "$APP_USER" --preserve-env npx --no-install prisma migrate deploy --schema=prisma/mariadb/schema.prisma
ADMIN_EXISTS="$(mariadb -N -e "SELECT COUNT(*) FROM erp_pos.users WHERE email='admin@erp-platform.local'" 2>/dev/null || echo 0)"
if [ "${ADMIN_EXISTS:-0}" = "0" ]; then sudo -u "$APP_USER" --preserve-env npm run seed; else echo "Platform admin exists — seed skipped."; fi

step "Build"
sudo -u "$APP_USER" --preserve-env npm run build

step "Start web + worker (pm2)"
sudo -u "$APP_USER" bash -c "cd '$APP_DIR' && set -a && . ./.env && set +a && \
  (pm2 describe erp-web >/dev/null 2>&1 && pm2 restart erp-web --update-env || pm2 start .next/standalone/server.js --name erp-web) && \
  (pm2 describe erp-worker >/dev/null 2>&1 && pm2 restart erp-worker --update-env || pm2 start npm --name erp-worker -- run worker) && pm2 save"
env PATH="$PATH:/usr/bin" pm2 startup systemd -u "$APP_USER" --hp "$(getent passwd "$APP_USER" | cut -d: -f6)" >/dev/null || true

step "HTTPS with Caddy"
cat > /etc/caddy/Caddyfile <<EOF
{
  ${EMAIL:+email ${EMAIL}}
}
${DOMAIN} {
  encode gzip
  reverse_proxy 127.0.0.1:3000
}
EOF
systemctl reload caddy || systemctl restart caddy

step "Check"
for i in $(seq 1 30); do curl -fsS http://127.0.0.1:3000/api/v1/health >/dev/null 2>&1 && break; sleep 2; done
curl -sS http://127.0.0.1:3000/api/v1/health || true
echo
echo "Done. Open https://${DOMAIN}/login"
echo "Platform admin: admin@erp-platform.local / password: the PLATFORM_ADMIN_PASSWORD line in ${APP_DIR}/.env"
echo "Logs: pm2 logs erp-web   |   pm2 logs erp-worker"
