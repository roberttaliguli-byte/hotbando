# HotBando `master_03` — Application & Database Reliability Audit

**Audit Date:** 11 December 2026 (`UTC`)  
**Repository / Branch / Base Commit:** `/tmp/hotbando-master03-audit` (`master_03` @ `07f32a3fd34b598d67d87928d5ce3c201d097e77`, dirty working tree preserved)  
**Target Architecture:** DigitalOcean Ubuntu 24.04 + Docker Compose + Node.js/Express + MySQL 8.0.46 + Redis 7 + Nginx

---

## 1. Baseline Inspection Findings (Phase 1)

Independent inspection of the prior recovery state in `master_03` showed that although initial retry helpers (`initDatabaseWithRetry`, `pingDatabase`), `/health/live`, `/ready`, `/health`, Compose `-h 127.0.0.1` checks, and `20261211_router_provisioning_v3.sql` existed and passed unit checks, **nine significant reliability and security gaps remained**:

1. **Fatal Crash Under Live Cold-Boot Race (`ERR_HTTP_HEADERS_SENT` -> `process.exit(1)`):** Caught directly during Phase 7 live process simulation (`verify_phase7_fast.sh`). When `/api/packages` hit the DB-down `503` guard after CSRF token generation dirtied `req.session`, `express-session` attempted `MySQLStore.set()` inside `res.end()`, received `ECONNREFUSED`, and invoked its callback asynchronously after headers were sent (`index.js:141`), throwing `ERR_HTTP_HEADERS_SENT` and terminating Node with exit code `1`.
2. **Startup Listener Blocked for Up to 30s:** `startServer()` awaited `initDatabaseWithRetry()` *before* calling `httpServer.listen(PORT)`, leaving `/health/live`, `/ready`, and `/health` unreachable (`ECONNREFUSED`) throughout transient MySQL warmup.
3. **Authentication Errors Misclassified as Retryable (`config/database.js`):** `isRetryableDbError()` included `ER_ACCESS_DENIED_ERROR`, causing wrong credentials to loop through `8`–`10` backoff retries instead of failing fast; invalid DB/host errors (`ER_BAD_DB_ERROR`, `ENOTFOUND`) were similarly unclassified; session timezone setup interpolated `DB_SESSION_TIMEZONE` into raw SQL.
4. **Duplicate Eager Session Pool (`MySQLStore`):** `new MySQLStore({...})` created a separate unmonitored MySQL pool at module load and ran `CREATE TABLE IF NOT EXISTS sessions` before DB readiness existed. Passing session cookies to `/health/live` also risked hitting MySQL if not isolated.
5. **Broken Pool Connections & Shutdown Gaps:** `pingDatabase()` released broken connections back into the pool instead of calling `connection.destroy()` and lacked a ping timeout; `config/database.js` lacked `closePool()`, and `index.js` had **zero `SIGTERM`/`SIGINT` graceful shutdown handling**.
6. **Optional Redis Treated as Hard `503` Dependency & Stale Cache Client:** `REDIS_ENABLED=true` caused `/ready` and `/health` to return HTTP `503` whenever Redis was down—even though sessions use `MySQLStore` and rate limits are in-memory, while `utils/cache.js` captured `null` in `constructor()` before `connectRedis()` finished and never recovered when Redis reconnected.
7. **Scheduler Cooldown & Shutdown Defects:** `services/paymentReconciler.js` recorded `lastRunAt = Date.now()` before querying MySQL (burning a 10-minute cooldown on transient `ECONNREFUSED`); `utils/routerStatusMonitor.js` lacked `stopStaleRouterMonitor()` and overlap protection; `utils/expiryScheduler.js` lacked `.unref()` and graceful `stop()`.
8. **1-Second Recovery Lockout:** An earlier `lastReadinessProbeAt` 1000ms debounce in `ensureDatabaseOnlineFast()` rejected an API retry that arrived immediately after MySQL recovered.
9. **SQL Schema Metadata Leak:** `routes/resellerAdmin.js` returned `detail: e.sqlMessage` in JSON 500 responses on `/resellers` and `/assign`.

---

## 2. Fixes Implemented & Files Changed

| File | Reliability / Security Improvement |
|---|---|
| `config/database.js` | Added `classifyDbError()` (`auth_error`, `config_error`, `schema_error`, `pool_exhausted`, `pool_closed`, `transient_error`, `unknown_error`), removed `ER_ACCESS_DENIED_ERROR` from retryable errors, validated & parameterized `SET time_zone = ?`, added `connectTimeout` / `queueLimit`, added `pool.on('error')`, destroyed failed sockets + added timeout in `pingDatabase()`, added `totalTimeoutMs` + `AbortSignal` cancellation to `initDatabaseWithRetry()`, guarded closed-pool queries (`POOL_CLOSED`), and exported `closePool()`. |
| `config/redis.js` | Tracked structured `redisState` (`enabled`, `required`, `status`, `reconnectAttempts`), added `REDIS_CONNECT_TIMEOUT_MS`, exported `disconnectRedis()` and `getRedisState()`, and kept startup failure non-fatal. |
| `utils/cache.js` | Resolved `isRedisReady() ? getRedisClient() : null` dynamically per operation so Redis recovery automatically restores distributed caching while preserving in-memory fallback. |
| `index.js` | Bound `httpServer.listen(PORT)` before `initDatabaseWithRetry` so `/health/live` serves `200` and `/ready` / `/health` / `/api/*` fail closed with `503` immediately; moved DB-down `/api/*` readiness gate **ahead** of `express-session`/CSRF; shared `db` pool with `MySQLStore({ createDatabaseTable: false }, db)`; skipped `MySQLStore` on `PROBE_PATHS`; guarded `res.headersSent` in session callback and error handler; normalized Redis readiness to non-blocking unless `REDIS_REQUIRED=true`; implemented `SIGTERM`/`SIGINT` `gracefulShutdown()`. |
| `utils/expiryScheduler.js` | Called `.unref()` on interval, tracked `activePromise` and `stop(timeoutMs)`, classified mid-tick DB degradation, and prevented re-entrant ticks. |
| `utils/routerStatusMonitor.js` | Added in-flight deduplication (`checkStaleRouters`) and `stopStaleRouterMonitor(timeoutMs)`. |
| `services/paymentReconciler.js` | Moved `lastRunAt = Date.now()` after initial DB query succeeds so transient DB outages do not suppress reconciliation for 10 minutes. |
| `routes/resellerAdmin.js` | Removed `detail: e.sqlMessage` from `POST /resellers` and `POST /assign` error responses. |
| `routes/zeroTouch.js` | Returned `503 DB_UNAVAILABLE` sanitized response on transient DB errors in `handleHeartbeat`. |
| `docker-compose.yml`, `docker-compose.prod.yml` | Added `start_period: 30s` on `app` and `db` healthchecks alongside `-h 127.0.0.1` so cold reboot warmups do not prematurely trigger unhealthy container state. |
| `tests/databaseStartupResilience.test.js`, `tests/appDatabaseReliability.test.js` | Updated and expanded full automated matrix covering Scenarios 1–10, Phase 4 Redis/Scheduler/Reconciler resilience, and Phase 8 error-leak safety. |

---

## 3. Verification Scope & Production Non-Mutation Confirmation

- **Production Droplet (`104.248.252.18`):** Zero mutations performed. No deploy, no reboot, no container restart, no live DB migration, no credential change, and no firewall/WireGuard change executed in this mission.
- **Disclosures:** Live production deployment of these local hardening fixes and a real reboot of the production Droplet with the updated image have not yet been executed pending explicit approval.
