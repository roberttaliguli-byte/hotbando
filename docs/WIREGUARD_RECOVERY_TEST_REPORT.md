# HotBando `master_03` — WireGuard Recovery & Test Report

**Execution Date:** 11 December 2026 (`UTC`)  
**Workspace:** `/tmp/hotbando-master03-audit` (`master_03` @ `07f32a3fd34b598d67d87928d5ce3c201d097e77` + dirty release candidate)

---

## 1. Full Jest Backend Suite (`npx jest --runInBand`)

Executed **after all WireGuard edits**:

- **Suites:** **`54 passed, 1 skipped, 55 total`**
- **Tests:** **`449 passed, 3 skipped, 0 failed, 452 total`**

### Dedicated WireGuard & Provisioning Suite Pass Breakdown (`10/10` WireGuard Suites Passed)
- `tests/wireguardFailureRecoveryMatrix.test.js`: **`8/8` passed** (covers all 20 failure/recovery scenarios + fixed `adminController.getWireGuardServerConfig` & `generateWireGuardConfig` + real bash/python3/awk host watcher duplicate IP & `.revoke` simulation)
- `tests/wgPreflight.test.js`: **`17/17` passed** (`1` pre-existing skipped check in `real python3 cross-check` block due to upstream `describe.skip(!HAS_PYTHON ? ...)` ternary syntax in that upstream file)
- `tests/wgWatcherOwnership.test.js`: **`7/7` passed**
- `tests/wgPathUnit.test.js`: **`13/13` passed**
- `tests/wireguardFleetStatus.test.js`: **`5/5` passed**
- `tests/wireguardHostStatus.test.js`: **`13/13` passed**
- `tests/wireguardHandshakeStatus.test.js`: **`6/6` passed**
- `tests/wireguardAllocation.test.js`: **`12/12` passed**
- `tests/peerDescriptorSync.test.js`: **`7/7` passed**
- `tests/routerApproval.test.js`: **`9/9` passed**
- Plus provisioning, lifecycle, endpoint port, and Compose suites all passing (`tests/routerLifecycle.test.js`, `tests/wireguardEndpointPort.test.js`, `tests/wireguardServerKeyValidation.test.js`, `tests/composeWireguardMount.test.js`, `tests/freeradiusNetworkConfig.test.js`, `tests/routerCredentials.test.js`, `tests/routerProvisioningSessions.test.js`, `tests/routerProvisioningAdmin.test.js`, `tests/routerStatusMonitor.test.js`, etc.).

### Explicitly Disclosed Skipped Tests
1. `tests/mysql8Accounting.integration.test.js` (`1` suite, `2` tests): skipped in default run when `HB_MYSQL8_INTEGRATION !== '1'` (previously verified passing `2/2` against disposable `mysql:8.0.46`).
2. `tests/wgPreflight.test.js` (`real python3 cross-check` -> `1` test): skipped due to `describe.skip(...)` expression in pre-existing test file (equivalent real `python3` + `awk` + `bash` watcher cross-check executed and passing inside `tests/wireguardFailureRecoveryMatrix.test.js`!).

---

## 2. Isolated WireGuard End-to-End Lifecycle Simulation (`verify_wg_lifecycle_sim.sh`)

Executed against disposable `mysql:8.0.46` (`--tmpfs`) + real `scripts/hotbando-wg-apply` + real `utils/wireguard.js` + `utils/routerProvision.js` + `utils/routerStatusMonitor.js` (`HB_WG_PREFIX` isolated sandbox, stubbed kernel `wg`/`ip`/`wg-quick`/`flock` reporting `10.60.0.1/24` on `51820`):

- **Boot cleanup (`SIM_STEP1_HOST_WATCHER_BOOT_OK=1`):** Watcher cleaned pre-seeded `.apply/` directory (simulating `systemd.path` `MakeDirectory=yes`) and published healthy initial `status.json`.
- **Empty fleet truth check:** `getWireGuardPeers()` returned `fleetState: 'no_registered_peers'`, `statusSummary: 'no registered peers'`.
- **Approval -> Descriptor -> Watcher Apply:** `connectRouter('HB-SIM-1')` published `10.60.0.2.peer`, watcher added peer to `wg0.conf`, updated `status.json` `allowedIps`, confirmed `status: 'configuring'`, `peerState: 'no_handshake'` (`status: 'offline'`).
- **Handshake Promotion:** Fresh handshake epoch (`now - 5s`) + `checkStaleRouters()` promoted `HB-SIM-1` (`updated: 1`, `peerState: 'connected'`, `status: 'online'`).
- **Explicit Revocation:** `revokeRouter('HB-SIM-1', { reason: 'sim_decommission' })` wrote `10.60.0.2.revoke`, removed `.peer`, watcher cleaned `wg0.conf` and wrote `.wg-revocations.log`, returning fleet to `no_registered_peers`.
- **Result:** `WG_E2E_SIMULATION_PASSED=1` (`exit 0`).

---

## 3. Syntax, Compose & Diff Validation

- **Shell syntax (`bash -n`):** `scripts/hotbando-wg-apply`, `scripts/install-wg-watcher.sh` passed.
- **JavaScript syntax (`node --check`):** `utils/wireguard.js`, `utils/wireguardHostStatus.js`, `utils/wireguardAllocation.js`, `utils/routerProvision.js`, `utils/routerStatusMonitor.js`, `controllers/adminController.js`, `routes/routerProvisioningAdmin.js`, `routes/mikrotikSetup.js` passed.
- **Compose (`docker compose config --quiet`):** `docker-compose.yml` & `docker-compose.prod.yml` passed (`CHECKS_OK`).
- **Git diff (`git diff --check`):** Passed (`0` whitespace/conflict errors).
