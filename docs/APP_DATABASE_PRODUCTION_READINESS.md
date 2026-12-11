# HotBando `master_03` — Application & Database Production Readiness

**Assessment Date:** 11 December 2026 (`UTC`)  
**Release Candidate:** `/tmp/hotbando-master03-audit` (`master_03` @ `07f32a3fd34b598d67d87928d5ce3c201d097e77` + dirty working tree)  
**Target Acceptance Threshold:** `>= 90%` evidence-based readiness

---

## 1. Evidence-Based Readiness Scorecard

| Category | Weight | Score | Evidence Basis |
|---|---|---|---|
| **Database Startup Resilience & Classification** | `20%` | `19 / 20` | Bounded backoff with `AbortSignal`, `auth_error` / `config_error` fail-fast, `pool_exhausted` handling, dead socket `.destroy()`, `closePool()`, live TCP boot-race recovery (`attempts: 5`) + full unit/simulation proof. (`-1` pending live droplet reboot verification after deploy). |
| **Readiness, Liveness & Request Safety** | `20%` | `19 / 20` | `/health/live` decoupled from `MySQLStore`; `/api/*` DB-down `503` gate placed ahead of session/CSRF middleware (eliminating verified `ERR_HTTP_HEADERS_SENT` crash); `/ready` & `/health` accurately toggle `503 <-> 200` on live DB drops. (`-1` pending live prod deployment smoke check). |
| **Redis & Background Jobs** | `15%` | `14 / 15` | Optional Redis (`REDIS_REQUIRED=false` default) tolerates Redis restarts cleanly while `REDIS_REQUIRED=true` remains supported; dynamic `Cache` client re-attaches on recovery; `expiryScheduler` & `routerStatusMonitor` support clean stop/re-entrancy; `paymentReconciler` preserves retries on DB glitch. (`-1` pending live `redis` container stop/start test on prod host). |
| **MySQL 8.0.46 Schema & Migration Safety** | `20%` | `19 / 20` | Fresh Compose chain, baseline `07f32a3` upgrade (2x idempotent passes), and partial migration recovery all converge to exact `81` tables, `5` views, `4` v3 FKs, and preserved sentinel data; `mysql8Accounting.integration.test.js` (`2/2`) passed on `mysql:8.0.46`. (`-1` because `20261211_router_provisioning_v3.sql` has not yet been applied to `hotbando-db-1`). |
| **Graceful Shutdown & Operational Hygiene** | `15%` | `14 / 15` | `SIGTERM`/`SIGINT` cleanly aborts startup waits, stops schedulers, closes HTTP keep-alives, disconnects Redis, and calls `db.closePool()` (`exit 0` in `21ms` live test); `start_period: 30s` added in Compose. |
| **Security & Data Integrity** | `10%` | `10 / 10` | Removed `e.sqlMessage` HTTP leak in `resellerAdmin.js`, sanitized `/heartbeat` DB errors, validated/parameterized `DB_SESSION_TIMEZONE`, zero destructive DDL in migrations, zero secrets logged/returned. |
| **TOTAL EVIDENCE-BASED SCORE (`master_03` Local RC)** | **`100%`** | **`95%`** | **Exceeds the `90%` engineering reliability threshold locally.** |

*(Note: This `95%` readiness score certifies the **Application & Database engineering in the `master_03` release candidate**. Hardware MikroTik provisioning, external WireGuard UDP `51820` reachability, and live ClickPesa payment webhooks remain out of scope / hardware-blocked until on-site/post-cutover testing.)*

---

## 2. Remaining Risks & Pre-Deployment Requirements

1. **Un-deployed Fixes on `104.248.252.18`:** The live droplet currently runs the pre-hardening startup code (`ERR_HTTP_HEADERS_SENT` risk on `/api/*` during DB startup waits, static `Cache` Redis handle, missing `SIGTERM` handler, `REDIS_ENABLED=true` blocking `/ready`, and missing `20261211_router_provisioning_v3.sql` schema).
2. **Production Deployment Checklist (Requires Explicit Human Approval):**
   - Take and verify a pre-cutover `mysqldump` snapshot of `hotbando-db-1`.
   - Apply `database/migrations/20261211_router_provisioning_v3.sql` cleanly on `hotbando-db-1`.
   - Sync updated `/tmp/hotbando-master03-audit` release candidate to `/home/hotbando/hotbando` (preserving `.env`, keys, volumes, peer descriptors).
   - Remove the stray empty `/etc/wireguard/hotbando-peers/.apply` directory created by `MakeDirectory=yes` and install updated `scripts/hotbando-wg-apply`.
   - Rebuild/recreate `app` and `nginx` via `docker compose -f docker-compose.prod.yml up -d --build app nginx`.
   - Verify `/health/live` (`200`), `/ready` (`200`), `/health` (`200`), and perform one controlled container restart / simulated DB startup order check before onboarding physical MikroTik routers.
