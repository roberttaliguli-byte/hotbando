#!/bin/sh
set -eu

TEMPLATE_DIR="/etc/nginx/hotbando-templates"
OUT_CONF="/etc/nginx/conf.d/default.conf"
TLS_DOMAIN="${TLS_DOMAIN:-hotbandowifi.online}"
TLS_HOSTS="${TLS_HOSTS:-hotbandowifi.online www.hotbandowifi.online}"

CERT_FILE="/etc/letsencrypt/live/${TLS_DOMAIN}/fullchain.pem"
KEY_FILE="/etc/letsencrypt/live/${TLS_DOMAIN}/privkey.pem"

if [ -f "$CERT_FILE" ] && [ -f "$KEY_FILE" ]; then
    SRC="$TEMPLATE_DIR/https.conf.template"
else
    SRC="$TEMPLATE_DIR/http-only.conf.template"
fi

sed -e "s|__TLS_DOMAIN__|${TLS_DOMAIN}|g" \
    -e "s|__TLS_HOSTS__|${TLS_HOSTS}|g" \
    "$SRC" > "$OUT_CONF"
