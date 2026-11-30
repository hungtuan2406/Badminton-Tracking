#!/usr/bin/env bash
set -euo pipefail

# Ubuntu / Debian VPS Setup Script for Badminton Vision PRO
# Usage: sudo bash deploy/setup-vps.sh yourdomain.com [email@example.com]

DOMAIN="${1:-}"
EMAIL="${2:-}"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="/var/lib/badminton-vision"

if [[ -z "$DOMAIN" ]]; then
  echo "Usage: sudo bash deploy/setup-vps.sh <your-domain.com> [ssl-email]"
  exit 1
fi

echo "==> 1. Installing Node.js 20 LTS, Nginx, and Certbot..."
apt-get update -y
apt-get install -y curl ca-certificates nginx certbot python3-certbot-nginx ufw

if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | cut -d. -f1 | tr -d v)" -lt 18 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi

if ! command -v pm2 >/dev/null 2>&1; then
  npm install -g pm2
fi

echo "==> 2. Preparing persistent data directory at $DATA_DIR..."
mkdir -p "$DATA_DIR/videos"
chmod 755 "$DATA_DIR"

echo "==> 3. Configuring Nginx for $DOMAIN..."
sed "s/yourdomain.com www.yourdomain.com/$DOMAIN/g" \
  "$APP_DIR/deploy/nginx-badminton-vision.conf" > /etc/nginx/sites-available/badminton-vision
ln -sf /etc/nginx/sites-available/badminton-vision /etc/nginx/sites-enabled/badminton-vision
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable nginx
systemctl restart nginx

echo "==> 4. Opening Firewall ports (SSH, HTTP, HTTPS)..."
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw --force enable

echo "==> 5. Starting Badminton Vision PRO with PM2..."
cd "$APP_DIR"
pm2 start ecosystem.config.js --env production || pm2 restart badminton-vision --update-env
pm2 save
pm2 startup systemd -u root --hp /root || true

echo "==> 6. Issuing Free HTTPS SSL Certificate (Let's Encrypt)..."
if [[ -n "$EMAIL" ]]; then
  certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$EMAIL" --redirect
else
  certbot --nginx -d "$DOMAIN" --register-unsafely-without-email --non-interactive --agree-tos --redirect
fi

echo ""
echo "✅ DEPLOYED SUCCESSFULLY!"
echo "   URL: https://$DOMAIN"
echo "   PM2 status: pm2 status"
echo "   Logs: pm2 logs badminton-vision"
