#!/usr/bin/env bash
# ONE-OFF: copies the whole S-One catalogue (with images) into the website database.
# Run on the VPS while S_ONE_API_KEY is still in /opt/stemmantra-site/.env:
#   bash import-s-one-products.sh            (auto-detects the live container)
#   bash import-s-one-products.sh <container>
# Safe to run again: products that are already stored are skipped.
set -euo pipefail

C="${1:-$(docker ps --filter 'name=^stemmantra_site_' --filter status=running --format '{{.Names}}' | head -n1)}"
[ -n "$C" ] || { echo "✖ No running stemmantra_site_* container found."; exit 1; }
echo "→ Using container: $C"

docker exec "$C" sh -c '[ -n "$S_ONE_API_KEY" ]' \
  || { echo "✖ S_ONE_API_KEY is not set in this container (/opt/stemmantra-site/.env)."; exit 1; }
docker exec "$C" test -f dist/scripts/import-products.js \
  || { echo "✖ This version has no importer yet. Deploy the latest commit first."; exit 1; }

cleanup() { docker exec "$C" rm -f /tmp/fetch-s-one.mjs /tmp/s-one.json >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker exec -i "$C" sh -c 'cat > /tmp/fetch-s-one.mjs' <<'JS'
import { writeFileSync } from 'node:fs';
const key = process.env.S_ONE_API_KEY;
const base = process.env.S_ONE_API_URL || 'https://one.stemmantra.com/api/products.php';
const out = process.argv[2];
const products = [];
const seen = new Set();
let cursor = null;
for (let page = 1; page <= 200; page++) {
  const url = new URL(base);
  url.searchParams.set('limit', '50');
  url.searchParams.set('images', '1'); // must be repeated on every page
  if (cursor) url.searchParams.set('cursor', cursor);
  let body;
  for (let attempt = 1; attempt <= 3 && !body; attempt++) {
    const res = await fetch(url, { headers: { 'X-API-Key': key, accept: 'application/json' }, signal: AbortSignal.timeout(60000) }).catch(() => null);
    if (res && (res.status === 401 || res.status === 403)) {
      console.error('✖ S-One rejected the API key (HTTP ' + res.status + '). Ask the S-One developer for a JSON export instead.');
      process.exit(2);
    }
    if (res && res.ok) body = await res.json().catch(() => null);
    if (!body) await new Promise((r) => setTimeout(r, attempt * 1500));
  }
  if (!body || body.ok !== true || !Array.isArray(body.products)) { console.error('✖ Page ' + page + ' failed; nothing was imported.'); process.exit(3); }
  products.push(...body.products);
  console.log('  page ' + page + ': ' + products.length + ' products so far');
  cursor = body.nextCursor || null;
  if (!cursor || seen.has(cursor)) break; // only a missing cursor is the end (an empty page is not)
  seen.add(cursor);
}
writeFileSync(out, JSON.stringify({ products }));
console.log('Downloaded ' + products.length + ' products.');
JS

echo "→ Downloading the catalogue from S-One (about a minute)…"
docker exec "$C" node /tmp/fetch-s-one.mjs /tmp/s-one.json

echo "→ Importing into the database (converts and uploads images; a few minutes)…"
if docker exec "$C" node dist/scripts/import-products.js /tmp/s-one.json; then
  echo "✔ Done. Reload https://www.stemmantra.com/products (changes show within about a minute)."
else
  echo "⚠ Finished with problems (see above). Run this script again: it only retries what is missing."
  exit 1
fi
