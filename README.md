# STEMmantra Website

www.stemmantra.com: the SEO-optimised website of STEMmantra (K-12 robotics & STEM education),
with an admin panel for the gallery, clients, testimonials, blog and enquiries.
> **Master The Skills "Drive Your Future..."**

## Structure

```
Stem_mantra/
├── backend/             # Node.js + TypeScript: Express 5 API, Prisma + PostgreSQL. Also serves the frontend.
│   ├── prisma/          # schema.prisma + migrations
│   └── src/             # modules: auth, gallery, clients, testimonials, blog, enquiries, uploads, media
├── frontend/            # Next.js 14 (App Router, Tailwind): public site + /login + /admin
├── deploy/              # nginx config, zero-downtime deploy script, backup script
├── Dockerfile           # one production image: backend + built frontend
├── docker-compose.yml   # runs on the VPS (pulls the image from GHCR)
└── .github/workflows/   # ci.yml, deploy.yml
```

## How it fits together

- **One Node.js process** (`backend/src/server.ts`) serves everything on the domain:
  `/api/*` (REST API), `/media/*` (uploaded images, streamed from Backblaze B2) and all other
  URLs through Next.js (the website and the admin panel).
- Public pages load their content (gallery, clients, testimonials, blog) from the API on the
  server, so search engines get complete HTML. `sitemap.xml` and `robots.txt` are generated.
- **Admin:** `https://www.stemmantra.com/login`. The super admin is created on start-up from
  `ADMIN_*` (the same credentials as the LMS) if none exists.
- **Contact / demo forms** are saved in the database (visible under Admin → Enquiries) and
  emailed to `ENQUIRY_RECIPIENTS` (sales@stemmantra.com) through the LMS's Brevo SMTP account.
- **Uploads** are checked, resized, converted to WebP (plus a thumbnail) and stored in the LMS
  B2 bucket under `B2_PREFIX/` (`website/` in production, `website-dev/` locally).

## Local development

```bash
npm run install:all                      # backend + frontend dependencies
cp backend/.env.example backend/.env     # fill in DATABASE_URL, SMTP, B2 (B2_PREFIX=website-dev), ADMIN_*
cd backend && npx prisma migrate dev && cd ..   # creates the database and tables
npm run dev                              # site + API + admin with hot reload on http://localhost:<PORT>
```

Checks (the same ones CI runs): `npm run type-check`, `npm run lint`, `npm run build`.

**Changing the database:** edit `backend/prisma/schema.prisma`, run
`cd backend && npx prisma migrate dev --name <what-changed>` and commit the new migration.
CI fails if the schema has changes that no migration covers.

## Logs and monitoring

- **Terminal / `docker compose logs`:** one line per API request (status, duration). In
  development every SQL query is printed with its duration (`LOG_QUERIES`). Queries over 200 ms
  are always logged as `SLOW QUERY`.
- **SigNoz:** set `OTEL_EXPORTER_OTLP_ENDPOINT` (plus `OTEL_EXPORTER_OTLP_HEADERS` for SigNoz
  Cloud) to send traces (HTTP, Express, every Prisma query), metrics and logs. If it is empty,
  telemetry is off.

## Deployment (VPS, Docker, GitHub Actions)

Push to `main` → **CI** (backend: type-check, build, migrations; frontend: type-check, lint,
build) → **image built and pushed** to `ghcr.io/arya4546/stem_mantra` → **SSH to the VPS** →
`deploy/deploy.sh` (zero downtime, see below; it fails and keeps the old version running if the new
one is not healthy).

On every start the container runs `prisma migrate deploy` (which creates the `stemmantra_site`
database the first time), then ensures the super admin exists. On the first start it also
imports the photos, clients and testimonials that were on the static site. Products are stored in
the database and pushed by S-One (see "Products" below).

### Zero-downtime deploys (blue/green)

Two copies of the site exist, **blue** (port 3002) and **green** (port 3012). nginx points at one of
them through `/etc/nginx/snippets/stemmantra-upstream.conf`. A deploy starts the idle colour with
the new image, waits until it is healthy and serves pages, points
nginx at it (`nginx -s reload` keeps serving in-flight requests), checks the site through nginx and
only then stops the old colour. If any check fails, the old version keeps serving and the deploy
fails with the logs. The extra memory (about one more container) is needed only for a minute or two.

- **Rollback:** deploy an older commit: `cd /opt/stemmantra-site && bash deploy/deploy.sh <old-commit-sha>`
  (GHCR keeps every image by commit sha; the last three are also kept on the VPS).
- **Database migrations must be additive** (add tables/columns; remove or rename in a later deploy),
  because during the switch the old and the new code briefly run against the same database.
- Which colour is live: `cat /etc/nginx/snippets/stemmantra-upstream.conf` (3002 = blue, 3012 = green).

Ports on the VPS: `3000` LMS, `3001` TinkerGyan, `3002` / `3012` this site (blue / green, bound to 127.0.0.1; nginx proxies to the live one).

### One-time VPS setup

1. The LMS must be running: this site uses its Postgres container (`stemmantra_db`) through its
   Docker network (`stemmantra-lms_default`), with a separate database `stemmantra_site`.
2. `git clone git@github.com:Arya4546/Stem_mantra.git /opt/stemmantra-site`
3. Create `/opt/stemmantra-site/.env` from `backend/.env.example`, then run `chmod 600 .env`:
   - `SITE_URL=https://www.stemmantra.com` and `B2_PREFIX=website`
   - `DATABASE_URL=postgresql://<LMS POSTGRES_USER>:<LMS POSTGRES_PASSWORD>@stemmantra_db:5432/stemmantra_site?schema=public`
   - `SMTP_*`, `BACKBLAZE_*` and `ADMIN_*` copied from the LMS `.env`
   - a new `JWT_ACCESS_SECRET`: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`
4. Let the VPS pull from GHCR: `docker login ghcr.io` (a GitHub user plus a PAT with `read:packages`),
   or make the package public.
5. DNS (Hostinger): point the `@` and `www` **A records** at the VPS. Leave MX / SPF / DKIM /
   DMARC and every other record untouched (email stays on Hostinger).
6. nginx + certificate (needs step 5 to have propagated):
   ```bash
   mkdir -p /var/www/certbot /var/cache/nginx
   cp deploy/nginx/stemmantra.com-http.conf /etc/nginx/sites-available/stemmantra.com-http
   ln -s /etc/nginx/sites-available/stemmantra.com-http /etc/nginx/sites-enabled/
   nginx -t && systemctl reload nginx
   certbot certonly --webroot -w /var/www/certbot -d stemmantra.com -d www.stemmantra.com \
     --deploy-hook "systemctl reload nginx"
   ln -s /etc/nginx/sites-available/stemmantra.com /etc/nginx/sites-enabled/   # first time only
   sudo bash deploy/install-nginx.sh      # HTTPS config + upstream snippet (deploy.sh also does this on its first run)
   ```
   Certificates renew automatically through certbot's systemd timer (`certbot renew --dry-run` to test).
   `install-nginx.sh` is safe to run again; it restores the old config if `nginx -t` fails.
7. After the first GitHub Actions build: `cd /opt/stemmantra-site && bash deploy/deploy.sh latest`.

**GitHub repository secrets:** `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`, `VPS_PORT` (same as the LMS).

### Day-to-day on the VPS

```bash
cd /opt/stemmantra-site
docker ps --filter name=stemmantra_site          # which colour is running + health
docker logs -f stemmantra_site_blue              # or _green: live logs (requests, slow queries, errors)
docker exec -it stemmantra_db psql -U <LMS POSTGRES_USER> -d stemmantra_site
```

**Backups:** the site's data lives in the `stemmantra_site` database inside the LMS Postgres
container. Back it up together with the LMS database (e.g. `pg_dump -d stemmantra_site`).
Uploaded images are in B2 under `website/`.

### Backups

`deploy/backup/pg-backup.sh` dumps every database in the shared Postgres container (LMS, TinkerGyan,
website) to `/var/backups/postgres/<db>_<date>.sql.gz`, plus the roles. It runs daily at 02:30 from
`/etc/cron.d/pg-backup`, keeps 30 days (`KEEP_DAYS`) and deletes older dumps only after a fully
successful run. Copy it to the VPS with `scp deploy/backup/pg-backup.sh root@<vps>:/usr/local/sbin/`
(not into the git checkout, so `git pull` never conflicts). Check `tail /var/log/pg-backup.log`.

Restore one database: `gunzip -c /var/backups/postgres/<db>_<date>.sql.gz | docker exec -i stemmantra_db
sh -c 'psql -U "$POSTGRES_USER" -d <db>'` (into an empty database). Set `RCLONE_REMOTE` for a copy
off the server. Uploaded images are in B2, not in these dumps.

## Admin users, roles and permissions

- **Users** (`/admin/users`): invite people by email. They get a one-time link (expires in 72 h) to choose their own password. You can also resend an invite, send a reset link (expires in 2 h), sign someone out everywhere (this also clears a login lock), deactivate, or delete. If email can't be sent, a Super Admin sees the link to share by hand.
- **Roles** (`/admin/roles`): a role is a set of permissions (`module.action`). Presets are Super Admin (locked, full access), Admin, Editor and Viewer. The Super Admin can create and edit roles. Edits apply on the next request; nobody needs to sign out.
- **Attribute rules:** blog permissions can be limited to *own posts*. Enquiry permissions can be limited to *Contact* or *Demo*. Publishing, unpublishing, and editing or deleting a live post all need `blog.publish`.
- **Audit log** (`/admin/audit`): Super Admin only. This can't be granted. It lists every sign-in and change, with who, when and from which IP.
- **Safety rules (server-enforced):**
  - Nobody can give out or manage more access than they have.
  - Nobody can change their own role or account here.
  - The last active Super Admin can't be removed.
  - User and role changes are serialised with a database lock.
- **Adding an admin endpoint:** every route in an admin router must start with `requirePermission(...)` (or `requireSuperAdmin` / `anySignedIn`). The server refuses to start if one doesn't. Permissions are listed in `backend/src/shared/permissions/catalogue.ts`.

## Products (pushed by S-One)

The public `/products` page reads the `products` and `product_images` tables. The website no longer
calls the S-One API: S-One sends changes to us.

Set `PRODUCTS_INGEST_API_KEY` (`openssl rand -hex 32`) in `/opt/stemmantra-site/.env`, redeploy, and give the
key to the S-One team. Every request needs the header `X-API-Key: <key>`.

| Request | Body | Effect |
| --- | --- | --- |
| `POST /api/integrations/products` | `{ "products": [ … ] }` (max 50) or one product object | Creates or updates by `id` |
| `POST /api/integrations/products/delete` | `{ "ids": ["12", "13"] }` | Deletes those products |
| `DELETE /api/integrations/products/:id` | | Deletes one product |

A product has the same fields as S-One's products API: `id` (required, letters/digits/`-`/`_`),
`name` (required), `sku`, `category`, `brand`, `description`, `unit`, `sellingPrice`, `gstPercent`, `images`.
`images` holds up to 3 base64 data URLs (`data:image/jpeg;base64,…`) or https URLs on `PRODUCTS_IMAGE_HOSTS`.
Leave `images` out to keep the stored images; `[]` removes them. Images are converted to WebP and
stored in B2. An unchanged image list is not processed again, so re-sending the full catalogue is cheap.
With images, send about 10 products per request (the body limit is 19 MB).

The response lists each product as `created`, `updated`, `unchanged` or `failed` (with the reason).
It is HTTP 200 unless no product could be saved (422). Every push is recorded in the audit log.

```bash
curl -X POST https://www.stemmantra.com/api/integrations/products \
  -H "X-API-Key: $KEY" -H "Content-Type: application/json" \
  -d '{"products":[{"id":"101","name":"Arduino Uno R3","category":"Boards","sellingPrice":650,"gstPercent":18}]}'
```

To load a saved S-One response (JSON file) once: `npm run products:import -- file.json` locally, or on the VPS
`docker cp file.json <container>:/tmp/p.json && docker exec <container> node dist/scripts/import-products.js /tmp/p.json`.

## Notes

- URLs have no trailing slash; old `/page/` links redirect permanently (308) to `/page`.
- `frontend/src/_deferred_routes/` is parked code from the static-export days. It is not built,
  and the new admin panel replaces it.
