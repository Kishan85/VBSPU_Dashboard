#!/usr/bin/env bash
# Run ONCE on the server (SSH) if https://dashboard.vbspuresult.org.in shows 403.
# Usage: bash fix-403-vbspuresult.sh

set -euo pipefail

ROOT=/var/www/html/dashboard.vbspuresult.org.in
FRONT="$ROOT/frontend"
BACK="$ROOT/backend"

echo "== folders =="
mkdir -p "$FRONT" "$BACK" "$BACK/logs"

echo "== permissions (nginx must read) =="
chmod 755 /var/www /var/www/html "$ROOT" "$FRONT" || true
if [ -d "$FRONT" ]; then
  find "$FRONT" -type d -exec chmod 755 {} \;
  find "$FRONT" -type f -exec chmod 644 {} \;
fi

echo "== frontend check =="
if [ -f "$FRONT/index.html" ]; then
  ls -la "$FRONT/index.html"
else
  echo "MISSING index.html — run GitHub deploy on branch deploy/dashboard-vbspuresult"
  ls -la "$FRONT" || true
fi

echo "== .env PORT/CORS =="
if [ -f "$BACK/.env" ]; then
  grep -E '^(PORT|CORS_ORIGIN|TRUST_PROXY)=' "$BACK/.env" || true
  sed -i 's/^PORT=.*/PORT=5061/' "$BACK/.env"
  grep -q '^PORT=' "$BACK/.env" || echo 'PORT=5061' >> "$BACK/.env"
  if grep -q '^CORS_ORIGIN=' "$BACK/.env"; then
    sed -i 's|^CORS_ORIGIN=.*|CORS_ORIGIN=https://dashboard.vbspuresult.org.in|' "$BACK/.env"
  else
    echo 'CORS_ORIGIN=https://dashboard.vbspuresult.org.in' >> "$BACK/.env"
  fi
  if grep -q '^TRUST_PROXY=' "$BACK/.env"; then
    sed -i 's/^TRUST_PROXY=.*/TRUST_PROXY=1/' "$BACK/.env"
  else
    echo 'TRUST_PROXY=1' >> "$BACK/.env"
  fi
  echo "updated:"; grep -E '^(PORT|CORS_ORIGIN|TRUST_PROXY)=' "$BACK/.env"
else
  echo "NO .env — copy from demo then edit:"
  echo "  cp /var/www/html/vbspu-dashboard.demoquaeretech.in/backend/.env $BACK/.env"
fi

echo "== nginx root must be $FRONT =="
grep -R "dashboard.vbspuresult.org.in" -n /etc/nginx/sites-enabled/ 2>/dev/null || true
grep -R "root " /etc/nginx/sites-enabled/*vbspu* /etc/nginx/sites-enabled/*dashboard* 2>/dev/null || true

echo "== reload nginx =="
nginx -t && systemctl reload nginx

echo "== PM2 API on 5061 =="
if [ -f "$BACK/ecosystem.config.cjs" ]; then
  cd "$BACK"
  export PM2_APP_NAME=vbspu-api-vbspuresult
  export PORT=5061
  pm2 delete vbspu-api-vbspuresult 2>/dev/null || true
  pm2 start ecosystem.config.cjs --update-env
  pm2 save
  pm2 describe vbspu-api-vbspuresult | head -n 20
fi

ss -lntp | grep -E ':5061\b' || echo "WARN: 5061 not listening"
curl -sS -o /dev/null -w "GET / → %{http_code}\n" http://127.0.0.1/ -H "Host: dashboard.vbspuresult.org.in" || true
curl -sS http://127.0.0.1:5061/api/health || true
echo
echo "Done. Soft-refresh https://dashboard.vbspuresult.org.in"
