# HotBando `master_03` — Production Reboot Audit

**Audit Date:** 11 December 2026 (`UTC`)  
**Production Host:** DigitalOcean Droplet `104.248.252.18` (Ubuntu 24.04 LTS, read-only inspection at `15:45:03 UTC`, uptime ~8 minutes post-reboot)  
**Target Branch / Release Candidate:** `master_03` (`07f32a3fd34b598d67d87928d5ce3c201d097e77` + dirty recovery changes in `/tmp/hotbando-master03-audit`)

---

## 1. Post-Reboot Infrastructure Observations (What Passed vs. What Failed)

### What Passed on Reboot
- **Systemd & Kernel:** `systemctl --failed` reported `0` failed units.
- **WireGuard Hub (`wg0`):** `wg-quick@wg0.service` started automatically on boot, bringing up `wg0` at `10.60.0.1/24` on UDP port `51820` with preserved server identity (`PGVEZwNxuuFNBMXwxwGgZCbkGe0s0g2Yy9DFY6K6NDU=`, `0` registered peers).
- **Host Watcher Units:** `hotbando-wg-apply.path` and `hotbando-wg-apply.timer` were active (`hotbando-wg-apply.service` ran cleanly).
- **Docker Containers:** `hotbando-app-1`, `hotbando-db-1`, `hotbando-redis-1`, `hotbando-nginx-1`, `hotbando-freeradius-1`, and `hotbando-backup-1` all came up running (with app, MySQL, and Redis reporting Docker health `healthy`).
- **Public HTTPS Ingress:** Both `https://hotbandowifi.online/health` and `https://www.hotbandowifi.online/health` returned `HTTP 200` after startup settled.

### What Failed / Revealed Defects During Startup & Inspection
1. **Transient DB Startup Connection Refusal (`15:36:24.462Z`):**  
   `hotbando-app-1` logged `Database connection failed: connect ECONNREFUSED 172.19.0.3:3306` immediately on boot before recovering later without container restart.
2. **Misattributed WireGuard Fleet-Status Failure (`15:36:24.652Z`):**  
   `hotbando-app-1` logged `WireGuard fleet status query failed (ECONNREFUSED)` followed at `15:36:24.654Z` by `Router status refresh skipped: verified WireGuard peer status is unavailable`.
3. **Host `.apply` Directory Collision Bug (Live Host Observation):**  
   `hotbando-wg-apply.path` specifies `MakeDirectory=yes` on `/etc/wireguard/hotbando-peers/.apply`. At boot (`14:27`), systemd created `.apply` as a `drwx------ root:root` **directory** instead of letting the app create a regular trigger file. On the next peer write (`triggerApply()`), `fs.writeFileSync('/host-wireguard-peers/.apply', ...)` inside `hotbando-app-1` would fail with `EISDIR`.
4. **Empty Blocked-Peers JSON Formatting Defect (`scripts/hotbando-wg-apply`):**  
   `publish_status()` formatted an empty `$blocked_peers` argument via CSV splitting in Python as `"applyBlockedPeers": [[]]`, which `scripts/hotbando-wg-apply` now avoids via `${2:-}` normalization (`[]`).

---

## 2. Startup Timing & Database Readiness Analysis

### Root Cause of `172.19.0.3:3306 ECONNREFUSED`
1. **Parallel Container Restart Across Reboot:** Docker Compose `depends_on` governs `docker compose up` orchestration, not `dockerd` auto-restart after a host reboot (`restart: always`/`unless-stopped`). At boot, `dockerd` started `hotbando-db-1` at `15:36:18.569Z` and `hotbando-app-1` at `15:36:18.583Z` (**14 ms apart**).
2. **Unix Socket vs. TCP Healthcheck:** Both `docker-compose.yml` and `docker-compose.prod.yml` checked MySQL readiness via `mysqladmin ping -h localhost`, which probes the Unix domain socket before InnoDB crash recovery finished binding TCP `3306` (`15:36:25.092Z`).
3. **Single-Shot Startup Query & Eager Schedulers (`config/database.js` & `index.js`):**  
   - `config/database.js` called `promisePool.getConnection()` once at module load with zero retry loop.  
   - `index.js` started the HTTP listener and background schedulers (`startExpiryScheduler()`, `startStaleRouterMonitor()`, payout/payment workers) without gating on database readiness.  
   - `/health` returned HTTP `200` statically (`res.json({ status: 'ok' })`) even when essential dependencies were unavailable.

### Implemented Fixes in `master_03`
- **`config/database.js`:** Added bounded exponential backoff `initDatabaseWithRetry()`, live `pingDatabase()`, and state tracking (`getDatabaseReadiness()`, `isDatabaseReady()`, `markDatabaseReady()`, `markDatabaseDegraded()`), while preserving `promisePool` as the default CommonJS export.
- **`index.js`:**
  - Separated `/health/live` (process liveness -> always `200`), `/ready` and `/health/ready` (strict dependency readiness -> `200` when DB and required Redis are up, `503` otherwise), and `/health` (returns `503` if DB or required Redis is down, `200` with live WG management summary when ready).
  - Updated `startServer()` to wait for bounded `initDatabaseWithRetry()` before starting `startExpiryScheduler()`, `startStaleRouterMonitor()`, and interval jobs; if DB starts degraded, background schedulers stay paused until the background recovery probe succeeds.
- **`utils/expiryScheduler.js`:** Added `ensureDatabaseReady()` guard and `try/finally` lock release so ticks never collide or hammer a downed DB.
- **`docker-compose.yml` & `docker-compose.prod.yml`:** Changed MySQL healthchecks from `-h localhost` to `-h 127.0.0.1` so TCP listener availability is verified.

---

## 3. WireGuard Fleet-Status `ECONNREFUSED` Analysis

### Root Cause
`hotbando-app-1` does **not** contact an HTTP agent or non-existent `hotbando-wg-agent`. The production host uses `hotbando-wg-apply` (triggered via `hotbando-wg-apply.path` / `.timer`), writing status JSON to `/etc/wireguard/.wg-status-result/status.json`, mounted read-only into the container at `/var/run/hotbando/wg-status-result`.

The misattribution happened inside `utils/wireguard.js:getWireGuardPeers()`:
1. `routerStatusMonitor.startStaleRouterMonitor()` ran an immediate initial tick at `15:36:24.652Z` before MySQL finished opening port `3306`.
2. `getWireGuardPeers()` executed `SELECT ... FROM mikrotiks` **inside the same `try/catch`** as `readHostStatus()`, catching MySQL's `ECONNREFUSED 172.19.0.3:3306` and logging:
   `WireGuard fleet status query failed` (`ECONNREFUSED`).
3. `routerStatusMonitor.js` then saw `!peerStatus.success` and logged:
   `Router status refresh skipped: verified WireGuard peer status is unavailable`.

### Implemented Fixes in `master_03`
- **`utils/wireguard.js`:**
  - Split DB lookup errors (`code: 'DB_QUERY_FAILED'`, `dbErrorCode`) from host WireGuard watcher errors (`WireGuardHostStatusError` / `WG_HOST_STATUS_UNAVAILABLE`) so a MySQL startup delay is never reported as a WireGuard failure.
  - Added truthful reporting fields on `getWireGuardPeers()` and `getServerStatus()`: `hasRegisteredPeers`, `peerCount`, `managementAvailable`, `hostStatusVerified`, and `statusSummary` (`'no registered peers'` when `0` active peers exist, never treating `0` peers as connected routers).
  - Updated `triggerApply()` to remove a stray empty `.apply` directory (`fs.rmdirSync`) before writing `.apply` when `systemd.path` `MakeDirectory=yes` creates one on Linux boot.
- **`utils/routerStatusMonitor.js`:** Logs `Router status refresh deferred: database is unavailable` on `DB_QUERY_FAILED`/`ECONNREFUSED`, logs `WireGuard peer status is unavailable` only when the watcher status itself is missing/stale, and cleanly handles `peerCount === 0` (`statusSummary: 'no registered peers'`) without mutating `mikrotiks.status`.
- **`scripts/hotbando-wg-apply` & `scripts/install-wg-watcher.sh`:** Safely remove any stray empty `.apply` directory during install and apply cycles, and fix empty `blocked_peers` serialization (`[]` instead of `[[]]`).

---

## 4. Verification Status Summary
| Area | Production (`104.248.252.18`) | Local `master_03` Release Candidate |
|---|---|---|
| Infrastructure recovery (systemd, `wg0`, containers) | Verified running post-reboot (`15:45:03 UTC`) | N/A |
| DB retry/backoff & readiness separation | Pending deployment of updated code | Verified by `tests/databaseStartupResilience.test.js` (`4/4`) |
| WireGuard DB error split & `0` peer truthfulness | Pending deployment of updated code | Verified by `tests/wireguardFleetStatus.test.js` (`5/5`) & `tests/routerStatusMonitor.test.js` (`2/2`) |
| `.apply/` directory collision guard | Present on host at `/etc/wireguard/hotbando-peers/.apply` until deployed | Fixed in `utils/wireguard.js`, `scripts/hotbando-wg-apply`, `scripts/install-wg-watcher.sh` (`tests/wgWatcherOwnership.test.js` `7/7`) |
