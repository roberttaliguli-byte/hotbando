# RB3011 model-first enrollment — production deployment plan

**Status:** PLANNED, NOT EXECUTED  
**Prepared:** 2026-12-19  
**Target:** `root@104.248.252.18` (SSH key `~/.ssh/digitalocean_key`)  
**Repo on server:** `/home/hotbando/hotbando`  
**Active compose file:** `/home/hotbando/hotbando/docker-compose.yml` (not `docker-compose.prod.yml`)

This document is the exact plan for deploying the application code at commit `383f632` (model-first enrollment, isolated RB3011UiAS wired-AP script) to the production droplet. The local branch also carries docs-only commits on top of `383f632`; they are not needed in the image. A temporary ref at `383f632` is used for the bundle so the deployed revision is unambiguous. Nothing below has been run against the server.

**Superseded port note:** Later revisions reserve `ether2` for local admin/configuration management and use only `ether3`–`ether10` plus `sfp1` for wired APs. The `ether2 wired AP` verification strings below are historical to this plan.

---

## 1. Read-only facts established before writing this plan

| Item | Observed |
| :--- | :--- |
| SSH | `root@104.248.252.18` reachable with the stored `~/.ssh/digitalocean_key` |
| Server checkout | branch `master_03`, HEAD `ae66356`, clean working tree |
| Local baseline | local `master_03` is also `ae66356`; feature commit `383f632` is one commit ahead, with docs-only commits after it |
| Running stack | `hotbando-app-1`, `hotbando-db-1`, `hotbando-redis-1`, `hotbando-nginx-1`, `hotbando-freeradius-1`, `hotbando-backup-1`; app/db/redis healthy |
| Running app image | `hotbando-app`; `utils/routerModels.js` and `utils/routerProvisionRb3011.js` are absent; `HOTBANDO_SOURCE_COMMIT` is empty |
| Health | `https://127.0.0.1/health/live` returns `{"status":"alive"}` |
| Database | `router_provisioning_sessions.target_model` does **not** exist; no migration-ledger table; 1 router row, 5 enrollment sessions |
| Env | `SERVER_PUBLIC_HOST`, `SERVER_PUBLIC_IP`, `MIKROTIK_API_PASSWORD`, `HOTSPOT_ADMIN_PASSWORD`, `RADIUS_SECRET` are present in `.env` (values not displayed) |
| Bundle mechanism | `git bundle create … feat/rb3011-model-enrollment` + `git fetch <bundle> refs/heads/feat/rb3011-model-enrollment` + `git merge --ff-only FETCH_HEAD` was verified locally in a throwaway clone |

The transfer uses a git bundle, so **no push to GitHub is required**.

---

## 2. Scope and non-goals

**In scope**

1. Fast-forward the server checkout from `ae66356` to `383f632`.
2. Apply the additive, idempotent `target_model` migration.
3. Rebuild and recreate only the `app` container, with `HOTBANDO_SOURCE_COMMIT` baked in.
4. Verify code, schema, health, and frontend asset presence.

**Out of scope — do not do this during this deployment**

- No MikroTik device, router registration, or provisioning script execution.
- No WireGuard, UFW/DigitalOcean firewall, FreeRADIUS, or host watcher changes.
- No rotation of secrets, no `.env` edits.
- No destructive database cleanup; the migration only adds one nullable column.
- No claimed end-to-end onboarding success (see §9).

---

## 3. Preconditions

- [ ] Explicit owner approval to execute this plan.
- [ ] A short maintenance window; the `app` container will be recreated (brief request interruption).
- [ ] Re-run the state check in §4 immediately before starting; abort if HEAD is no longer `ae66356`, the tree is dirty, or sessions/routers changed unexpectedly.
- [ ] Backups in §5 complete and their sizes/hashes recorded.
- [ ] Rollback commands in §8 reviewed.

---

## 4. Step 0 — re-check current state (read-only)

```bash
ssh -i ~/.ssh/digitalocean_key -o BatchMode=yes root@104.248.252.18 'bash -s' <<'REMOTE'
set -euo pipefail
cd /home/hotbando/hotbando
echo "HEAD=$(git rev-parse HEAD)"
echo "BRANCH=$(git rev-parse --abbrev-ref HEAD)"
echo "STATUS_BEGIN"
git status --short
echo "STATUS_END"
docker ps --format 'table {{.Names}}\t{{.Status}}'
docker exec hotbando-db-1 sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -D "$MYSQL_DATABASE" -N -e "SELECT \"routers\",COUNT(*) FROM mikrotiks; SELECT \"sessions\",COUNT(*) FROM router_provisioning_sessions;" 2>/dev/null'
REMOTE
```

Expected: `HEAD=ae66356…`, branch `master_03`, no status lines, 1 router, 5 sessions. Stop if anything differs.

---

## 5. Step 1 — backups (server-side, non-destructive)

```bash
ssh -i ~/.ssh/digitalocean_key -o BatchMode=yes root@104.248.252.18 'bash -s' <<'REMOTE'
set -euo pipefail
cd /home/hotbando/hotbando

# Git-level rollback point for the checkout.
git bundle create /tmp/hotbando-pre-rb3011-rollback.bundle HEAD

# Full checkout backup. Includes .env; keep it private.
tar czf /tmp/hotbando-checkout-pre-rb3011.tgz \
    --exclude=node_modules --exclude=logs --exclude=data --exclude=frontend/dist .
chmod 600 /tmp/hotbando-checkout-pre-rb3011.tgz

# Logical database backup.
docker exec hotbando-db-1 sh -c \
    'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --routines --triggers "$MYSQL_DATABASE"' \
    | gzip > /tmp/hb-pre-rb3011-db.sql.gz
chmod 600 /tmp/hb-pre-rb3011-db.sql.gz

# Optional image-level rollback point (uses extra disk).
docker commit hotbando-app-1 hotbando-app-pre-rb3011:backup >/dev/null

ls -lh /tmp/hotbando-pre-rb3011-rollback.bundle \
       /tmp/hotbando-checkout-pre-rb3011.tgz \
       /tmp/hb-pre-rb3011-db.sql.gz
REMOTE
```

Record the printed sizes. Do not copy backup files into this chat.

---

## 6. Step 2 — transfer artifacts from the local machine

```bash
cd /home/malochief/Projects/hotbando

# Bundle must name a ref, not a bare SHA; verified locally.
# Create a temporary ref at the code commit, excluding later docs-only commits.
git branch -f deploy-rb3011 383f632
git bundle create /tmp/hotbando-rb3011.bundle deploy-rb3011

scp /tmp/hotbando-rb3011.bundle \
    root@104.248.252.18:/tmp/hotbando-rb3011.bundle
scp database/migrations/20261218_rb3011_model_enrollment.sql \
    root@104.248.252.18:/tmp/hb-target-model.sql
```

Local bundle should list one ref: `refs/heads/deploy-rb3011` at `383f632…`.

---

## 7. Step 3 — apply code, migrate, rebuild (server)

```bash
ssh -i ~/.ssh/digitalocean_key -o BatchMode=yes root@104.248.252.18 'bash -s' <<'REMOTE'
set -euo pipefail
cd /home/hotbando/hotbando

# 1. Code: fast-forward only. Aborts if history diverged.
git fetch /tmp/hotbando-rb3011.bundle refs/heads/deploy-rb3011
git merge --ff-only FETCH_HEAD

# 2. Database: additive, idempotent column.
docker exec -i hotbando-db-1 sh -c \
    'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -D "$MYSQL_DATABASE"' \
    < /tmp/hb-target-model.sql

# 3. Rebuild only the app image and recreate only the app container.
export HOTBANDO_SOURCE_COMMIT="$(git rev-parse HEAD)"
docker compose -f docker-compose.yml build app
docker compose -f docker-compose.yml up -d --no-deps app
REMOTE
```

Notes:

- `docker compose up -d --no-deps app` avoids touching db, redis, nginx, freeradius, and backup.
- The Dockerfile builds the Vue frontend during `build app`, so the new model selector ships in the image.
- `HOTBANDO_SOURCE_COMMIT` is baked into the image via the compose build arg; the currently running image has it empty, so this deploy also fixes traceability.

---

## 8. Step 4 — verification (read-only)

```bash
ssh -i ~/.ssh/digitalocean_key -o BatchMode=yes root@104.248.252.18 'bash -s' <<'REMOTE'
set -euo pipefail
cd /home/hotbando/hotbando

echo "=== checkout ==="
git log --oneline -2

echo "=== container source commit ==="
docker inspect hotbando-app-1 --format '{{index .Config.Labels "com.docker.compose.image"}}'
docker exec hotbando-app-1 sh -c 'echo "SOURCE_COMMIT=$(printenv HOTBANDO_SOURCE_COMMIT)"; ls utils/routerModels.js utils/routerModelScripts.js utils/routerProvisionRb3011.js; grep -rl "ether2 wired AP" frontend/dist/assets 2>/dev/null | head -1'

echo "=== schema ==="
docker exec hotbando-db-1 sh -c \
    'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -D "$MYSQL_DATABASE" -N -e "SHOW COLUMNS FROM router_provisioning_sessions" 2>/dev/null' \
    | grep -E '^target_model\b'

echo "=== data counts ==="
docker exec hotbando-db-1 sh -c \
    'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -D "$MYSQL_DATABASE" -N -e "SELECT \"routers\",COUNT(*) FROM mikrotiks; SELECT \"sessions\",COUNT(*) FROM router_provisioning_sessions;" 2>/dev/null'

echo "=== health ==="
curl -sk --max-time 5 https://127.0.0.1/health/live; echo
docker ps --format 'table {{.Names}}\t{{.Status}}'
docker logs --tail 30 hotbando-app-1 2>&1
REMOTE
```

**Pass criteria**

- Checkout HEAD is `383f632…`.
- Container reports `SOURCE_COMMIT=383f632…` and all three new `utils/*.js` files exist.
- A built frontend asset contains `ether2 wired AP`.
- Schema output includes a `target_model` line (`varchar(64)`, `YES`, `NULL`).
- Router/session counts are unchanged (1 / 5 at plan time).
- Health returns `{"status":"alive"}` and app logs show no startup errors.

If any criterion fails, execute the rollback in §9 before attempting anything else.

---

## 9. Rollback

### Code rollback

```bash
ssh -i ~/.ssh/digitalocean_key -o BatchMode=yes root@104.248.252.18 'bash -s' <<'REMOTE'
set -euo pipefail
cd /home/hotbando/hotbando
git reset --hard ae66356
export HOTBANDO_SOURCE_COMMIT="$(git rev-parse HEAD)"
docker compose -f docker-compose.yml build app
docker compose -f docker-compose.yml up -d --no-deps app
REMOTE
```

### Database

Leave `target_model` in place. It is nullable and the old code ignores it, so it is backward compatible. Existing sessions have `NULL` and keep the legacy generic scripts.

Only if a separate approval is given, after confirming the backup in §5:

```sql
ALTER TABLE router_provisioning_sessions DROP COLUMN target_model;
```

### Full restore (last resort)

Stop `app`, restore `/tmp/hb-pre-rb3011-db.sql.gz` into the db container, restore the checkout tarball, rebuild, then start. This is destructive to rows created after the backup and needs explicit approval.

---

## 10. Pre-existing risks and blockers (not introduced by this deploy)

1. **WireGuard/RADIUS readiness:** `.env` contains `WG_INTERFACE` and `WG_NETWORK` but not `WG_SERVER_PUBLIC_KEY`, `WG_PORT`, `WG_PEERS_DIR`, or `WG_STATUS_FILE`. Prior audit documents record a hub key mismatch and missing host watcher/status artifacts. This deploy does not fix them.
2. **One router is already enrolled** and five enrollment sessions exist. The migration is additive and backward compatible for them; no session data is rewritten.
3. **No migration ledger:** applying the migration is tracked only by the column’s presence. Verification must inspect `information_schema` / `SHOW COLUMNS`.
4. **Compose file choice:** the live stack uses `docker-compose.yml`; `docker-compose.prod.yml` adds `TZ=Africa/Dar_es_Salaam`. Do not silently switch files during this deploy.
5. **No physical proof:** do not run enrollment, provisioning, or destructive tests against any customer/unknown MikroTik as part of this deploy.

---

## 11. Owner approval checklist

- [ ] Maintenance window agreed.
- [ ] §5 backups verified.
- [ ] §7 execution authorized.
- [ ] Rollback authority confirmed.
- [ ] Acceptance criteria in §8 agreed.

---

## 12. Execution record — 2026-12-19

**Status: EXECUTED AND VERIFIED.** Owner approval was given before execution.

| Step | Result |
| :--- | :--- |
| §4 state re-check | HEAD `ae66356`, clean tree, `master_03`, 1 router, 5 sessions — matched plan |
| §5 backups | Rollback bundle 3.9 MB, checkout tarball 12 MB, DB dump 43 KB gzipped, image snapshot `hotbando-app-pre-rb3011:backup` (298 MB) |
| §6 transfer | Bundle ref `refs/heads/deploy-rb3011` at `383f632…`; migration SQL copied |
| §7 code | Fast-forward `ae66356..383f632`; 14 files changed, 920 insertions, 49 deletions |
| §7 migration | `target_model varchar(64) YES NULL` now present; no rows rewritten |
| §7 rebuild | `hotbando-app:latest` rebuilt with `HOTBANDO_SOURCE_COMMIT=383f632…`; only `app` recreated |
| §8 verification | Checkout HEAD `383f632…`; three new `utils/*.js` files present; built asset contains `ether2 wired AP`; router/session counts unchanged; `/health/live` alive; app healthy with clean startup logs |
| Admin models endpoint | `GET /api/admin/router-provisioning/models` returns `401` unauthenticated (route mounted, auth enforced) |

No MikroTik device, WireGuard, firewall, FreeRADIUS, or env configuration was changed. Rollback artifacts remain on the droplet at the paths listed in §5. End-to-end onboarding is still not claimed; see the pre-existing blockers in §10.
