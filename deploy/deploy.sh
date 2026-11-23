#!/usr/bin/env bash
# Zero-downtime deploy. Runs on the VPS (called by .github/workflows/deploy.yml after `git pull`):
#   bash deploy/deploy.sh <image-tag>
#
# Two colours, blue (port 3002) and green (port 3012). nginx points at one of them (the port in
# /etc/nginx/snippets/stemmantra-upstream.conf is the source of truth). A deploy:
#   1. starts the OTHER colour with the new image          (visitors still hit the old one)
#   2. waits until it is healthy, serves pages, and has loaded the S-One catalogue
#   3. points nginx at it and reloads nginx                 (graceful: no dropped requests)
#   4. checks the site through nginx; if that fails, switches back
#   5. waits a few seconds, then stops the old colour
# If anything fails before step 3 the old copy simply keeps running and the deploy fails.
#
# Settings for tests (all optional): NGINX_SNIPPET, NGINX_TEST, NGINX_RELOAD, PUBLIC_CHECK_URL,
# DRAIN_SECONDS, PRODUCTS_WAIT_SECONDS, DEPLOY_PULL=0
set -euo pipefail

cd "$(dirname "$0")/.."
TAG="${1:-latest}"

SNIPPET="${NGINX_SNIPPET:-/etc/nginx/snippets/stemmantra-upstream.conf}"
NGINX_TEST="${NGINX_TEST:-nginx -t}"
NGINX_RELOAD="${NGINX_RELOAD:-systemctl reload nginx}"
PUBLIC_CHECK_URL="${PUBLIC_CHECK_URL-https://www.stemmantra.com/api/health}"
DRAIN_SECONDS="${DRAIN_SECONDS:-20}"
PRODUCTS_WAIT_SECONDS="${PRODUCTS_WAIT_SECONDS:-90}"
DEPLOY_PULL="${DEPLOY_PULL:-1}"
IMAGE_REPO="ghcr.io/arya4546/stem_mantra"
LEGACY=stemmantra_site          # the single container used before blue/green existed

say()  { printf '%s %s\n' "$(date '+%T')" "$*"; }
fail() { printf '%s ❌ %s\n' "$(date '+%T')" "$*" >&2; }

port_of()      { case "$1" in blue) echo 3002 ;; green) echo 3012 ;; esac; }
container_of() { echo "stemmantra_site_$1"; }
compose()      { local slot="$1"; shift; SLOT="$slot" SITE_PORT="$(port_of "$slot")" IMAGE_TAG="$TAG" docker compose -p "stemmantra-$slot" "$@"; }
exists()       { docker inspect "$1" >/dev/null 2>&1; }

# ── Preflight (nothing has been touched yet) ────────────────────────────
[ -f .env ] || { fail "$(pwd)/.env is missing — create it from backend/.env.example first."; exit 1; }
if [ ! -f "$SNIPPET" ]; then
  say "First zero-downtime deploy: installing the nginx upstream snippet (nginx keeps serving the current site)."
  bash deploy/install-nginx.sh || { fail "install-nginx.sh failed — nothing was changed. See the message above."; exit 1; }
fi

exec 9>.deploy.lock
flock -n 9 || { fail "Another deploy is already running."; exit 1; }

current_port="$(sed -nE 's/.*127\.0\.0\.1:([0-9]+).*/\1/p' "$SNIPPET" | head -1)"
case "$current_port" in
  3012) active=green; new=blue ;;
  3002) active=blue;  new=green ;;
  *)    fail "Cannot read the active port from $SNIPPET (found '${current_port:-nothing}')."; exit 1 ;;
esac
new_port="$(port_of "$new")"
new_container="$(container_of "$new")"
say "Active: ${active} (port ${current_port}) → deploying ${TAG:0:12} to ${new} (port ${new_port})"

# Containers that serve (or served) the old port and must be stopped after the switch.
old_containers=()
for c in "$LEGACY" "$(container_of "$active")"; do exists "$c" && old_containers+=("$c"); done

# Leftovers of an earlier failed deploy on the idle colour; and the legacy container, if it still
# holds the port that the new colour needs (it is not receiving traffic, nginx points elsewhere).
docker rm -f "$new_container" >/dev/null 2>&1 || true
if [ "$new" = blue ] && exists "$LEGACY"; then docker rm -f "$LEGACY" >/dev/null 2>&1 || true; fi

abort_new() {
  fail "$1"
  docker logs --tail 80 "$new_container" >&2 2>&1 || true
  docker rm -f "$new_container" >/dev/null 2>&1 || true
  fail "Deploy aborted. The previous version (${active}) is still serving traffic."
  exit 1
}

# ── 1. Start the new colour ────────────────────────────────────────────
if [ "$DEPLOY_PULL" = 1 ]; then compose "$new" pull site; fi
compose "$new" up -d --force-recreate site

# ── 2. Wait until it is ready ─────────────────────────────────────────
say "Waiting for ${new_container} to become healthy…"
status=starting
for _ in $(seq 1 80); do
  status="$(docker inspect -f '{{.State.Health.Status}}' "$new_container" 2>/dev/null || echo starting)"
  if [ "$status" = healthy ] || [ "$status" = unhealthy ]; then break; fi
  sleep 3
done
[ "$status" = healthy ] || abort_new "${new_container} is ${status}."

for path in / /products; do
  ok=0
  for _ in 1 2 3; do
    if curl -fsS --max-time 60 -o /dev/null "http://127.0.0.1:${new_port}${path}"; then ok=1; break; fi
    sleep 3
  done
  [ "$ok" = 1 ] || abort_new "GET ${path} failed on the new version."
done

# The S-One catalogue loads in the background (about a minute). Waiting here means visitors never see
# an empty Products page after the switch. If S-One is down, deploy anyway: it is not our outage.
if grep -qE '^S_ONE_API_KEY=.+' .env; then
  say "Waiting for the product catalogue (up to ${PRODUCTS_WAIT_SECONDS}s)…"
  loaded=0
  for _ in $(seq 1 $((PRODUCTS_WAIT_SECONDS / 3))); do
    if body="$(curl -fsS --max-time 10 "http://127.0.0.1:${new_port}/api/public/products/categories" 2>/dev/null)" \
       && printf '%s' "$body" | grep -q '"complete":true'; then loaded=1; break; fi
    sleep 3
  done
  if [ "$loaded" = 1 ]; then say "Catalogue loaded."; else say "⚠ Catalogue not fully loaded yet; continuing (it keeps loading in the background)."; fi
fi

new_instance="$(curl -fsS --max-time 10 "http://127.0.0.1:${new_port}/api/health" | sed -nE 's/.*"instance":"([^"]+)".*/\1/p')"
[ -n "$new_instance" ] || abort_new "The new version did not report its instance id on /api/health."

# ── 3. Switch nginx to the new colour ───────────────────────────────────
previous="$(cat "$SNIPPET")"
restore_nginx() {
  printf '%s\n' "$previous" > "$SNIPPET"
  bash -c "$NGINX_RELOAD" || true
}
printf 'server 127.0.0.1:%s;\n' "$new_port" > "${SNIPPET}.new"
mv -f "${SNIPPET}.new" "$SNIPPET"
if ! bash -c "$NGINX_TEST" || ! bash -c "$NGINX_RELOAD"; then
  restore_nginx
  abort_new "nginx rejected the new configuration."
fi
say "nginx now points at ${new} (port ${new_port})."

# ── 4. Prove that nginx now reaches the NEW container (not just "something answers") ──
# If nginx ignored the snippet, the old container would still answer; stopping it would then be an outage.
if [ -n "$PUBLIC_CHECK_URL" ]; then
  ok=0
  for _ in 1 2 3 4 5 6 7 8; do
    answer="$(curl -fsS --max-time 15 --resolve "www.stemmantra.com:443:127.0.0.1" "$PUBLIC_CHECK_URL" 2>/dev/null || true)"
    if printf '%s' "$answer" | grep -q "\"instance\":\"${new_instance}\""; then ok=1; break; fi
    sleep 2
  done
  if [ "$ok" != 1 ]; then
    restore_nginx
    abort_new "nginx is not serving the new version after the switch; switched back."
  fi
  say "Verified through nginx: the new container is answering."
fi

# ── 5. Retire the old colour ───────────────────────────────────────────
if [ "${#old_containers[@]}" -gt 0 ]; then
  say "Letting in-flight requests finish (${DRAIN_SECONDS}s), then stopping: ${old_containers[*]}"
  sleep "$DRAIN_SECONDS"
  for c in "${old_containers[@]}"; do
    docker stop -t 30 "$c" >/dev/null 2>&1 || true
    docker rm "$c" >/dev/null 2>&1 || true
  done
fi

# Keep the newest three images (current, previous, one spare for a quick rollback); remove the rest.
docker image ls "$IMAGE_REPO" --format '{{.CreatedAt}}|{{.Repository}}:{{.Tag}}' 2>/dev/null \
  | grep -v ':<none>' | sort -r | tail -n +4 | cut -d'|' -f2 | xargs -r docker rmi >/dev/null 2>&1 || true
docker image prune -f >/dev/null 2>&1 || true

say "✅ STEMmantra site deployed (${TAG:0:12}) — now serving from ${new} on port ${new_port}"
