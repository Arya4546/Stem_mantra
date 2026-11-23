#!/usr/bin/env bash
# ONE-TIME step on the VPS, before the first zero-downtime deploy:
#   sudo bash deploy/install-nginx.sh
# Installs the upstream snippet (pointing at the container that is serving today) and the updated
# site config. nginx is only reloaded after `nginx -t` passes; on any problem the old config is
# restored. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/.."

SNIPPET_DIR="${SNIPPET_DIR:-/etc/nginx/snippets}"
SNIPPET="$SNIPPET_DIR/stemmantra-upstream.conf"
SITE_CONF="${SITE_CONF:-/etc/nginx/sites-available/stemmantra.com}"
NGINX_TEST="${NGINX_TEST:-nginx -t}"
NGINX_RELOAD="${NGINX_RELOAD:-systemctl reload nginx}"
NGINX_DUMP="${NGINX_DUMP:-nginx -T}"

mkdir -p "$SNIPPET_DIR"
stamp="$(date +%Y%m%d-%H%M%S)"

had_snippet=0; [ -f "$SNIPPET" ] && had_snippet=1
if [ "$had_snippet" = 0 ]; then
  # The container that serves traffic today listens on 3002 (it becomes "blue").
  printf 'server 127.0.0.1:3002;\n' > "$SNIPPET"
fi
[ -f "$SITE_CONF" ] && cp "$SITE_CONF" "${SITE_CONF}.bak-${stamp}" && backup="${SITE_CONF}.bak-${stamp}" || backup=""
cp deploy/nginx/stemmantra.com.conf "$SITE_CONF"

# nginx must really load the snippet (e.g. sites-enabled/stemmantra.com must link to $SITE_CONF)
if bash -c "$NGINX_TEST" && bash -c "$NGINX_DUMP" 2>/dev/null | grep -q 'stemmantra-upstream.conf'; then
  bash -c "$NGINX_RELOAD"
  echo "✅ nginx updated. Snippet: $SNIPPET → $(cat "$SNIPPET")"
  [ -n "$backup" ] && echo "   Previous site config saved as $backup"
else
  echo "❌ nginx -t failed, or nginx does not load $SITE_CONF — restoring the previous configuration." >&2
  [ -n "$backup" ] && cp "$backup" "$SITE_CONF"
  [ "$had_snippet" = 0 ] && rm -f "$SNIPPET"
  exit 1
fi
