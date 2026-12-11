# Pure HotBando vs. `master_03` — Comparative Architecture & Porting Decisions

**Reference Checkout:** `/tmp/pure-hotbando-head`  
**Target Checkout:** `/tmp/hotbando-master03-audit` (`master_03` base `07f32a3fd34b598d67d87928d5ce3c201d097e77`)

---

## 1. Incompatible Infrastructure Assumptions (Explicitly Excluded from `master_03`)

`pure_hotbando` targeted an alternative cloud topology (`Supabase / PostgreSQL + Render + HTTPS-proxy WG on UDP/443`). Per architectural constraints, none of that infrastructure was imported into `master_03`:

| Subsystem | `pure_hotbando` Reference Assumption | `master_03` / DigitalOcean Production Reality | Porting Decision |
|---|---|---|---|
| **Database** | PostgreSQL (`pg` / Supabase client, `$1` placeholders, `RETURNING`, `rowCount`) | MySQL `8.0.46` (`mysql2/promise`, `?` placeholders, `affectedRows`, MySQL Views) | Rewrote all new persistence (`routerProvisioningSessions.js`, `routerCredentials.js`, `routerProvision.js`, `zeroTouch.js`) for MySQL 8.0.46 + idempotent `20261211_router_provisioning_v3.sql` |
| **WireGuard Hub** | Dev test subnet `10.77.0.0/24` (port `443` / `51820` test values, Render API host) | Production `wg0` `10.60.0.1/24` on `104.248.252.18:51820` (`hotbandowifi.online`), host watcher `hotbando-wg-apply` | Retained `10.60.0.0/24`, `10.60.0.1`, port `51820`, `hotbando-wg-apply`, and preserved `wg0` identity |
| **FreeRADIUS** | Dev PostgreSQL RADIUS / CoA assumptions | Dockerized FreeRADIUS (`freeradius/perl/hotbando_auth.pl` + 5 MySQL views) on `10.60.0.1:1812` & `1813` | Retained ports `1812/1813` against `10.60.0.1` and omitted stale `/radius incoming` port `1700` rules |
| **Public Domain** | Varied Render/test base URLs | `https://hotbandowifi.online` | Centralized `utils/publicBaseUrl.js` (`hotbandowifi.online` canonical fallback) |

---

## 2. Router Provisioning, Generator & Confirmation Comparison

### Previous Gaps in `master_03` Before Porting
1. **Enrollment Security & Schema:** `master_03` lacked owner-issued v3 single-use enrollment sessions (`router_provisioning_sessions`), two-step `/prepare` -> `/register` serial verification, and split per-router credential storage (`router_credentials` with separate `heartbeat`, `poll`, `management`, and pending rotation columns).
2. **RouterOS 7.19 RB2011 Syntax & Migration Gaps:**
   - Unquoted/unbalanced RouterOS `where` predicates and block braces that trigger `expected end of command` on RouterOS 7.19 import (fixed in `pure_hotbando` after commit `8e4b8f1` and verified in `/tmp/pure-hotbando-head/utils/routerProvision.js`).
   - Lack of staged Wi-Fi radio migration (`wlan*`/`wifi*` -> `bridge-hotbando`) with active default-route verification and rollback guard.
   - Missing dynamic WAN interface detection (using `[find list="WAN"]`) when routers do not use `ether1` or use SFP/other ports.
   - Wired-only routers (`$wirelessCount = 0`) needed clean completion without failing radio migration.
3. **RADIUS Settings:** `master_03` previously referenced legacy CoA/incoming expectations and needed exact alignment with FreeRADIUS `1812/1813` against `10.60.0.1`.
4. **Confirmation State Machine:** `master_03` lacked explicit `# HOTBANDO-PROVISION-READY-V1`, `# HOTBANDO-CONFIG-APPLIED-V1`, and `# HOTBANDO-CONFIGURED-V1` lifecycle enforcement, `config_revision` correlation (`mikrotiks.config_revision` vs. `reported_config_revision`), and `generateConfirmationScript()`.
5. **Admin UI & Endpoints:** Missing `/api/admin/router-provisioning/*`, `POST /api/zero-touch/prepare`, `POST /api/zero-touch/provision/status`, `/poller-refresh/{verify,activate}`, and updated `frontend/src/views/admin/Routers.vue` v3 enrollment modal.

### Components Ported & Adapted from `pure_hotbando` -> `master_03`
- `services/routerProvisioningSessions.js` (MySQL 8.0.46)
- `services/routerCredentials.js` (MySQL 8.0.46)
- `utils/publicBaseUrl.js` & `utils/routerStatusError.js`
- `routes/routerProvisioningAdmin.js` (mounted at `/api/admin/router-provisioning` in `index.js`)
- `routes/zeroTouch.js` (v3 endpoints, `config_revision` verification, `verificationState` taxonomy, `GET /bootstrap` removed -> `410`)
- `utils/routerProvision.js` (RB2011 7.19 balanced-brace generator, `wanIface` dynamic WAN preservation, zero-radio wired support, `10.60.0.1` + `104.248.252.18:51820` WG config, `1812/1813` RADIUS, `generateConfirmationScript()`, `configRevision` embedding)
- `routes/mikrotikSetup.js` & `routes/setupWizard.js` (truthful `GET /server-status`, removed port `1700` recommendation)
- `database/migrations/20261211_router_provisioning_v3.sql` & `database/schema.sql`
- `frontend/src/views/admin/Routers.vue` + rebuilt `frontend/dist/` bundle
