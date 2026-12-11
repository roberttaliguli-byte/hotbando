# HotBando `master_03` — Production Readiness Report

**Assessment Date:** 11 December 2026 (`UTC`)  
**Release Candidate:** `/tmp/hotbando-master03-audit` on branch `master_03` (base commit `07f32a3fd34b598d67d87928d5ce3c201d097e77` + uncommitted audit/parity changes)  
**Production Target:** `root@104.248.252.18` (`/home/hotbando/hotbando`) — **NO unapproved changes applied in this mission**

---

## 1. Independent Readiness Breakdown (Status by Layer)

| Layer | Current Status | Evidence Summary |
|---|---|---|
| **1. Infrastructure recovered** | **VERIFIED (Live Droplet `104.248.252.18`)** | Post-reboot read-only inspection (`15:45:03 UTC`): `systemctl --failed` = `0`, `wg0` up (`10.60.0.1/24`, UDP `51820`, pubkey `PGVEZwNxuuFNBMXwxwGgZCbkGe0s0g2Yy9DFY6K6NDU=`), watcher units active, all 6 Docker containers running, HTTPS `/health` returning `200`. |
| **2. Application ready (local RC)** | **VERIFIED IN LOCAL RC (NOT YET DEPLOYED TO PROD)** | `52/53` Jest suites (`432/435` tests, `0` failures), `frontend/dist` built cleanly, `docker compose config` & JS/bash syntax checks clean. `/health/live`, `/ready`, and `/health` implemented and tested. **Not yet deployed** to `/home/hotbando/hotbando`. |
| **3. Database integration verified** | **VERIFIED ON DISPOSABLE MySQL 8.0.46 (NEW V3 MIGRATION NOT YET ON PROD)** | Fresh init & upgrade from `07f32a3` converged cleanly (`81` tables, `router_provisioning_sessions`, `router_credentials`, 4 new `mikrotiks` cols, `HB-SENTINEL` preserved). Production `hotbando-db-1` still lacks `20261211_router_provisioning_v3.sql`. |
| **4. WireGuard management verified** | **PARTIAL — LOCAL RC FIXED / LIVE HOST `.apply/` DEFECT PENDING DEPLOY** | Local RC cleanly separates DB `ECONNREFUSED` from host status errors, reports `'no registered peers'` honestly, and unlinks stray `.apply/` dirs. Live host currently still has `/etc/wireguard/hotbando-peers/.apply` as a `drwx------` directory created by `MakeDirectory=yes` at boot. |
| **5. Router configuration applied** | **NOT RUN ON PHYSICAL HARDWARE** | Generator & confirmation scripts verified against all 10+ parity scenarios in software (`routerParityMatrix.test.js`), not imported on a physical MikroTik device. |
| **6. Router connectivity verified** | **BLOCKED (0 Registered Peers)** | Production `wg0` has `0` registered peers (`mikrotiks = 0`); no remote router has completed a WireGuard handshake or v3 `/heartbeat` verification (`HOTBANDO-CONFIGURED-V1`). |
| **7. Physical MikroTik tested** | **NOT TESTED** | No physical `RB2011UiAS-2HnD` or other RouterOS 7.19 device was connected during this mission. |

---

## 2. Final Blockers & Operational Risks Before Customer Traffic

1. **Release Candidate Not Yet Deployed to `/home/hotbando/hotbando`:** All DB retry, `/ready` healthcheck, WireGuard error isolation, `.apply/` cleanup, v3 router provisioning backend/UI, and `20261211_router_provisioning_v3.sql` fixes live only in `/tmp/hotbando-master03-audit` until explicitly approved for deployment.
2. **Live Host `/etc/wireguard/hotbando-peers/.apply` Directory Collision:** Until updated `/usr/local/bin/hotbando-wg-apply` and `utils/wireguard.js` are deployed (and the stray empty `.apply/` directory on the droplet is removed), approving a new router in production would hit `EISDIR` when writing `.apply`.
3. **Production DB Pending `20261211_router_provisioning_v3.sql`:** New v3 endpoints (`/api/admin/router-provisioning/*`, `/api/zero-touch/prepare`, `/register`, `/heartbeat`) require `router_provisioning_sessions`, `router_credentials`, and the 4 new `mikrotiks` columns on `hotbando-db-1`.
4. **Hardware / External Network Unverified:** Physical MikroTik RouterOS 7.19 provisioning, DigitalOcean Cloud Firewall external UDP `51820` ingress, and live ClickPesa payment settlement (`CLICKPESA_TEST_MODE=true`) remain unverified without hardware/external probe/live merchant keys.

---

## 3. Deployment Recommendation

**Recommendation:** **STOP BEFORE DEPLOYMENT — READY FOR CONTROLLED CUTOVER UPON EXPLICIT HUMAN APPROVAL**

The local `master_03` release candidate resolves all audited startup, WireGuard reporting, and `pure_hotbando` router provisioning parity defects while preserving production MySQL, FreeRADIUS (`1812/1813`), and DigitalOcean `wg0` (`10.60.0.1/24`, UDP `51820`). It should **not** be declared fully "customer-traffic ready" until deployed, migrated, verified with a physical MikroTik router over WAN UDP `51820`, and validated with live ClickPesa credentials.

---

## 4. Exact Approval Required Before Production Deployment

Deployment to `104.248.252.18` requires explicit human approval for these ordered steps:

1. **Snapshot / Backup:** Verify a fresh MySQL dump of `hotbando-db-1` before running DDL (`database/migrations/20261211_router_provisioning_v3.sql`).
2. **Apply Database Migration:** Run `database/migrations/20261211_router_provisioning_v3.sql` against `hotbando-db-1` (do **not** alter existing `.env`, WireGuard keys, or customer rows).
3. **Deploy Release Candidate & Watcher Script:** Sync `/tmp/hotbando-master03-audit` (excluding `.env` and runtime data) to `/home/hotbando/hotbando`, install updated `/usr/local/bin/hotbando-wg-apply`, and clean the stray empty `/etc/wireguard/hotbando-peers/.apply` directory (without rotating `wg0` keys).
4. **Rebuild & Bounce App + Nginx Containers:** Run `docker compose -f docker-compose.prod.yml up -d --build app nginx` so `/ready`, DB retry logic, updated WG integration, v3 routes, and the rebuilt `frontend/dist` bundle take effect.
5. **Post-Cutover Smoke & Physical Router Onboarding:** Verify `GET /health/live`, `GET /ready`, `GET /health`, test adding a real MikroTik `RB2011UiAS-2HnD` (or equivalent RouterOS 7.19 router), confirm UDP `51820` handshake + `HOTBANDO-CONFIGURED-V1`, and verify FreeRADIUS auth/accounting over `10.60.0.1:1812-1813`.
