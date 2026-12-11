# HotBando `master_03` — Verification & Test Report

**Report Date:** 11 December 2026 (`UTC`)  
**Workspace:** `/tmp/hotbando-master03-audit` (`master_03` @ `07f32a3fd34b598d67d87928d5ce3c201d097e77` + uncommitted working tree changes)

---

## 1. Jest Backend & Contract Test Suite

Executed after all code and frontend edits via `npx jest --runInBand`:

- **Total Suites:** `53 total` -> **`52 passed`, `1 skipped`, `0 failed`**
- **Total Tests:** `435 total` -> **`432 passed`, `3 skipped`, `0 failures`**

### Skipped Tests Disclosed
1. **Suite skipped (`1` suite):** `tests/mysql8Accounting.integration.test.js` (skipped when `HB_MYSQL8_INTEGRATION !== '1'`; separate disposable MySQL 8.0.46 verification executed below).
2. **Test skipped inside `tests/wgPreflight.test.js` (`real python3 cross-check`):** `the preflight refuses when the real rewrite drops a live peer` (1 skipped test).
3. *(Remaining 2 skipped test counts belong to conditional blocks inside skipped suites reported by Jest's summary `3 skipped` out of `435` total).*

### Passing Suites Relevant to This Recovery & Parity Mission (All 52 Passing Suites Listed in Full)
- `tests/databaseStartupResilience.test.js` (`4/4` passed): bounded exponential backoff retry on `ECONNREFUSED`, max-retry degraded state reporting, `expiryScheduler.tick()` DB-unavailable skip + auto-resume, `/health/live` (`200`) vs `/ready` & `/health` (`503` when DB down).
- `tests/wireguardFleetStatus.test.js` (`5/5` passed): zero registered peers truthfulness (`'no registered peers'`, `peerCount: 0`), DB error classification (`DB_QUERY_FAILED`, not WG failure), missing/invalid host status handling, valid peer + handshake reporting, private key exclusion.
- `tests/routerStatusMonitor.test.js` (`2/2` passed): stale online -> offline transition, safe no-op when verified peer status unavailable.
- `tests/wgWatcherOwnership.test.js` (`7/7` passed): missing dir creation, clean dir pass, corrupted ownership recovery, wrong file type fail-closed, permission failure exit 3, valid `.peer` + `.apply` consumption, malformed `.peer` / `syncconf` rollback.
- `tests/wgPreflight.test.js`, `tests/wgPathUnit.test.js`, `tests/wireguardHostStatus.test.js`, `tests/wireguardHandshakeStatus.test.js`, `tests/composeWireguardMount.test.js`, `tests/peerDescriptorSync.test.js`, `tests/wireguardAllocation.test.js`, `tests/wireguardEndpointPort.test.js`, `tests/wireguardServerKeyValidation.test.js`.
- `tests/routerParityMatrix.test.js` (`11/11` passed):
  1. `RB2011UiAS-2HnD`, RouterOS `7.19`, `mipsbe`
  2. Alternate WAN (`sfp1` / `ether5` WAN)
  3. Existing default bridge with defconf WLAN
  4. Existing non-default LAN subnet (`172.22.0.1/24`)
  5. No wireless interface (wired router + external AP)
  6. Existing HotSpot configuration
  7. Existing WireGuard interface
  8. No active default route (aborts before mutation)
  9. Missing credentials / serial fail-closed
  10. Duplicate provisioning request idempotency (`configured` does not re-import)
  11. Confirmation script validation (`generateConfirmationScript()`)
- `tests/routerProvisionScripts.test.js`, `tests/routerApproval.test.js` (`9/9`), `tests/routerProvisioningSessions.test.js`, `tests/routerCredentials.test.js`, `tests/routerProvisioningAdmin.test.js`, `tests/provisioningFlow.test.js`, `tests/provisionPoll.test.js`, `tests/routerProvisionRegistrationIdentity.test.js`, `tests/routerRegistrationIdentity.test.js`, `tests/routerIdentity.test.js`, `tests/routerDetection.test.js`, `tests/routerFleetIdentity.test.js`, `tests/routerLifecycle.test.js`, `tests/routerManagerProvision.test.js`.
- `tests/mikrotikSetupQuickSetup.test.js`, `tests/setupWizardQuickSetup.test.js`, `tests/quickSetupWireguard.test.js`, `tests/mikrotikWriteTimeout.test.js`, `tests/mikrotikDisconnect.test.js`, `tests/adminRouterCounts.test.js`.
- `tests/databaseSchemaInitialization.test.js`, `tests/wireguardIpMigration.test.js`, `tests/expirySchedulerAccounting.test.js`, `tests/freeradiusNetworkConfig.test.js`, `tests/radiusAccounting.test.js`, `tests/radiusPostAuth.test.js`, `tests/nginxComposeConfig.test.js`, `tests/productionConfigValidation.test.js`.
- `tests/hotspotLogout.test.js`, `tests/hotspotPortalIdentityFlow.test.js`, `tests/hotspotDeviceStatus.test.js`, `tests/hotspotDisconnect.test.js`, `tests/hotspotCurrentTarget.test.js`, `tests/portalRouterIdentity.test.js`, `tests/paymentFulfillmentIdentity.test.js`, `tests/clickpesaRawBody.test.js`, `tests/securityHelpers.test.js`, `tests/noPublicDebugEndpoints.test.js`.

---

## 2. Disposable MySQL 8.0.46 Convergence & Migration Verification

Executed in an isolated `mysql:8.0.46` Docker container (`--network none`, `--tmpfs /var/lib/mysql`, removed cleanly afterward):

- **Scenario A (`hb_fresh`):** Applied `database/schema.sql`, `001-business-fixes.sql`, `migrate-hq-management.sql`, `freeradius/sql-views.sql`, then applied `database/migrations/20261211_router_provisioning_v3.sql` twice.
- **Scenario B (`hb_upgrade`):** Loaded baseline `07f32a3:database/schema.sql`, inserted sentinel rows (`users` + `mikrotiks` row `HB-SENTINEL`), then executed all **12 files** in `database/migrations/*.sql` sequentially **twice**, followed by `migrate-hq-management.sql` and `freeradius/sql-views.sql`.
- **Observed Results (`MYSQL8_CONVERGENCE_OK`, exit code `0`):**
  - `fresh_tables`: `81`
  - `upgrade_tables`: `81`
  - `fresh_v3_tables`: `router_credentials,router_provisioning_sessions`
  - `upgrade_v3_tables`: `router_credentials,router_provisioning_sessions`
  - `fresh_mikrotiks_v3_cols`: `config_revision,last_heartbeat_at,last_poll_at,reported_config_revision`
  - `upgrade_mikrotiks_v3_cols`: `config_revision,last_heartbeat_at,last_poll_at,reported_config_revision`
  - `sentinel_router_preserved`: `HB-SENTINEL pending`

---

## 3. Build, Syntax & Configuration Validation

- **Frontend Build (`cd frontend && npm run build`):** Vite `v5.4.21` built `174` modules into `frontend/dist/` cleanly (`0` errors, `35.02s`).
- **Docker Compose:** `docker compose -f docker-compose.yml config --quiet` and `docker compose -f docker-compose.prod.yml config --quiet` -> `COMPOSE_CONFIG_OK` (`0` errors; temporary validation `.env` cleaned up via `trap`).
- **JavaScript & Shell Syntax (`node --check`, `bash -n`):** Passed on all modified backend routes/services/utils (`index.js`, `config/database.js`, `utils/*`, `services/*`, `routes/*`) and watcher scripts (`scripts/hotbando-wg-apply`, `scripts/install-wg-watcher.sh`).
- **Diff Hygiene:** `git diff --check` exited `0` (verified again at final review).

---

## 4. Untested / Hardware-Blocked Behavior (Explicit Disclosure)

The following **cannot** be marked verified until tested on live production hardware and external networks:
1. **Physical MikroTik RouterOS 7.19 Hardware Import & Migration:** No physical `RB2011UiAS-2HnD` (or other RouterOS 7.19 unit) was connected or provisioned in this session (`mikrotiks = 0` on production). Balanced-brace syntax and state logic were verified by parser tests in Node/Jest, not live RouterOS CLI import on physical flash.
2. **End-to-End WAN UDP `51820` Handshake & DigitalOcean Cloud Firewall:** No off-droplet peer completed a live WireGuard handshake against `104.248.252.18:51820`, and DigitalOcean Cloud Firewall control-plane rules were not queried via API.
3. **Host Reboot Under Fixed Application Build:** Production rebooted successfully at `15:36 UTC` *before* the DB retry and `.apply/` directory fixes were applied; a controlled restart/reboot test with the new release candidate has not yet been executed.
4. **Live ClickPesa Settlement & End-User Portal Browser Walkthrough:** Production remains on `CLICKPESA_TEST_MODE=true` without live gateway credentials.
