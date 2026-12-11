# HotBando `master_03` — audit validation report

**Audited source:** branch `master_03`, commit `07f32a3fd34b598d67d87928d5ce3c201d097e77` in isolated checkout `/tmp/hotbando-master03-audit`.

## Local validation

- `docker compose config --quiet` passed for `docker-compose.yml` and `docker-compose.prod.yml` using temporary dummy-only values; the temporary file was removed. This validates Compose parsing/interpolation only.
- Full local Jest suite passed with permission for ephemeral local test listeners: **38 suites passed, 1 skipped; 286 tests passed, 3 skipped; 0 failed**. A restricted run previously failed because sandbox denied listener creation (`listen EPERM`); the permitted rerun passed. These tests do not access production.
- Audit docs passed `git diff --check`/whitespace validation; see final verification.

## Read-only production evidence — 11 December 2026

- SSH to `104.248.252.18` succeeded using the operator-provided identity; no private-key contents were read or displayed.
- Host is Ubuntu 24.04.5. Docker, host `wg-quick@wg0`, and host FreeRADIUS are active.
- App HTTPS health returned 200 and TLS verification succeeded for `hotbandowifi.online`.
- App container is `hotbando-app-1`; its application-selected MySQL is `hotbando-db-1`, database `hotbando`, MySQL 8.0.46. Aggregate query: zero `mikrotiks` rows. Schema query: `branches`, router-provisioning sessions and expected `radius_*` views absent. No customer rows/credentials were returned.
- Live `wg0`: `10.60.0.1/24`, UDP 51820, zero peers. App runtime config: `10.7.0.0/16`, server `.1`, port 51820; configured/live public-key fingerprints differ.
- No peer descriptors or HotBando watcher units; status path is an empty directory with no `status.json`. Descriptor mount permission is valid for app UID 1001.
- UFW default-deny incoming; no UDP allow rules for 51820/1812/1813. Active FreeRADIUS client config found only localhost. Cloud Firewall/external UDP reachability not verified.
- Host app checkout HEAD is `58029608c685386b77a5727487afddd85323fb2e`, detached with ten changed paths including deleted `.env.production`. No content from that file was read. Running image revision label is empty; 3 critical file hashes matched checkout, not full image provenance. All checkout changes were preserved.

## Scope and safety

No production files, services, Docker objects, databases, environment values, WireGuard state, firewall rules or routers were changed. No migration, deployment, payment, RADIUS request, or peer operation was run. Audit documentation only is present as untracked local files in the isolated `/tmp` checkout; no commit or push was made.
# Source remediation test follow-up — 11 December 2026

The original production-readiness observations above describe the audited production snapshot. The following results are from local changes in this isolated checkout only and do not update production status.

## Five blocker regressions

- **Provisioning:** `tests/provisionPoll.test.js` verifies host peer-apply failure blocks generated configuration delivery and successful state; heartbeat regression in `tests/provisioningFlow.test.js` proves it only updates liveness.
- **Router status:** `tests/routerLifecycle.test.js`, `tests/wireguardHandshakeStatus.test.js`, and `tests/routerStatusMonitor.test.js` verify a fresh router-specific handshake is required, future/missing/malformed/stale evidence fails closed, and persisted online status transitions offline when fresh host status no longer confirms the peer.
- **Network consistency:** `tests/freeradiusNetworkConfig.test.js` asserts Compose and FreeRADIUS use shared `WG_NETWORK` and a wildcard router client is absent. `tests/wireguardAllocation.test.js` covers non-default subnet allocation and tunnel detection from the configured CIDR rather than legacy `10.7`.
- **Schema initialization:** `tests/databaseSchemaInitialization.test.js` checks initialization ordering and branch-object contract in both Compose variants. This is static wiring coverage, not a real MySQL boot/migration run.
- **ClickPesa:** `tests/clickpesaRawBody.test.js` covers exact signed bytes, whitespace, JSON key ordering, changed body bytes, route middleware capture, and malformed JSON.

## Results

- Focused regression tests: **9 suites passed; 56 tests passed; 0 failed**.
- Full Jest suite after final subnet fixes: **42 suites passed, 1 skipped; 303 tests passed, 3 skipped; 0 failed**.
- Changed JavaScript `node --check`, FreeRADIUS shell `sh -n`, `git diff --check`, both Compose syntax/interpolation checks, and frontend production build passed.
- A true disposable MySQL fresh initialization and upgrade test could not be completed: Docker socket access was denied and the temporary local MariaDB startup did not complete cleanly. The disposable files were removed. This remains a verification blocker.
- Full Jest requires local ephemeral HTTP listeners. The sandbox-only `EPERM` attempt was rerun with local test-network permission and passed. No production access occurred.
- No production SSH, production DB operation, deployment, router test, commit, or push occurred.

**Classification:** provisioning, status, source subnet contract, and ClickPesa are FIXED AND TESTED locally; database migration wiring is STATICALLY TESTED but engine-level fresh/upgrade compatibility is PARTIALLY FIXED; production behavior REQUIRES LIVE INFRASTRUCTURE VERIFICATION.
