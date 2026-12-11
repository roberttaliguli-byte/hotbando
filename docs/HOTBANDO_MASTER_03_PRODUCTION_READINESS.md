# HotBando `master_03` — production readiness

**Decision: NO-GO for MikroTik onboarding or production-ready claims.** The production app responds over valid HTTPS, but its WireGuard identity does not match the live hub, the host peer watcher/status publisher is absent, the selected production database has no routers and lacks required schema objects, FreeRADIUS has no declared remote router clients, and inbound UDP is denied by host UFW. No repair or deployment was performed.

## CONFIRMED WORKING

- DigitalOcean host `104.248.252.18` is Ubuntu 24.04.5 and Docker is active.
- App, Nginx, Redis and MySQL containers are running; FreeRADIUS and `wg-quick@wg0` host services are active.
- `hotbandowifi.online` resolves to `104.248.252.18`; HTTPS `/health` returned `200`, TLS verification succeeded, and the Let's Encrypt certificate is valid through 10 March 2027.
- Nginx container publishes TCP 80/443 and its active config listens on both. App port 3000 is internal only.
- App UID 1001 can read/write the mounted host peer directory (host directory UID/GID 1001, mode 700). This removes permissions as the immediate descriptor-write blocker.
- Live `wg0` is active at `10.60.0.1/24`, UDP 51820. The host server private-key file contains one configured private-key line; its value was never displayed.
- Local `master_03` automated test evidence: 38 suites passed, 1 skipped; 286 tests passed, 3 skipped; 0 failed. These are local source tests, not production integration tests.

## CONFIRMED BROKEN / PRODUCTION BLOCKERS

1. **WireGuard runtime mismatch:** App environment is `10.7.0.0/16` and server IP `10.7.0.1`; live hub is `10.60.0.1/24`. App and host public-key fingerprints differ. Port agrees at 51820. Do not provision or rotate the hub identity until configuration is reconciled.
2. **No host apply path:** zero peers, zero `.peer` descriptors, no `hotbando-wg-apply` systemd units, and no `status.json` in the status directory. The app cannot demonstrate peer application or fresh status.
3. **Host network policy:** UFW is active, default-deny incoming, with no UDP 51820/1812/1813 allow rules. Cloud Firewall and external UDP behavior are unknown.
4. **RADIUS client policy:** host FreeRADIUS listens on all interfaces UDP 1812/1813, but active `.conf` client declarations include only `127.0.0.1`. A router NAS source is not authorized by the inspected declaration.
5. **Selected MySQL state/schema:** app-connected database is `hotbando`, MySQL 8.0.46; zero `mikrotiks` rows. It has `locations` and `mikrotiks` but not `branches` or the expected `radius_*` views. Only `radius_usage_sessions` is present with a `radius%` name. A second MySQL container exists but is not selected by the app.
6. **Deployment provenance:** host checkout HEAD is `58029608c685386b77a5727487afddd85323fb2e`, detached, with ten changed paths, including a deleted `.env.production`. The running image has no source revision label. Hashes of three sampled critical files match checkout, not all image contents. The checkout is not the audited `master_03` commit `07f32a3fd34b598d67d87928d5ce3c201d097e77`. Preserve these changes.

## SOURCE-LEVEL DEFECTS (not all proven in running image)

- In audit target `master_03`, `utils/routerProvision.js:493-505` discards a failed host peer-apply result and marks the router configured/online. The live image's `utils/routerProvision.js` hash differs from the audited source, so this exact defect is **not confirmed in the running image**.
- `routes/zeroTouch.js` hash matches the audited source; its heartbeat path sets stored `status='online'` for configured routers without a WG handshake. This makes stored status an unreliable operational signal.
- `utils/routerStatusMonitor.js` logs stale routers but does not transition stored status offline; admin router list returns stored status.
- Fresh Compose schema omits `branches` required by router/location queries; the same omission is confirmed in the selected production DB.
- Webhook source parses JSON globally before route-level raw parsing and may verify reserialized bytes. Mounted production callback behavior and payment provider configuration were not tested.
- WG router private keys and PSKs are stored in plaintext MySQL text fields in audited source. Actual database disk/backups encryption was not inspected.
- Shared registration credential appears in generated URL query in audited source, creating proxy-log/config-export exposure risk.

## CONFIGURATION / DOCUMENTATION MISMATCHES

- Runtime app WG values remain `10.7/16`; live hub is `10.60/24`. The source defaults were changed to `10.60/24`, so production environment drift is confirmed.
- Source `freeradius/clients.conf` still declares `10.7/16`; the inspected production FreeRADIUS client file has only localhost.
- `docs/DEPLOYMENT.md` targets `master_02`, obsolete DB/Redis ports, and stale payment callback paths.
- Compose/source Nginx expectations differ from actual: production Nginx container handles 80/443, while app remains internal.
- The app-selected database is `hotbando-db-1`; `hotbando-deploy-db-1` is a separate container and not the current app authority.

## UNVERIFIED

- DigitalOcean Cloud Firewall state and external UDP 51820/RADIUS reachability.
- Full image revision/source provenance and effect of the ten dirty checkout paths.
- Active FreeRADIUS SQL module/query selection, SQL connectivity, Access-Accept/Reject and accounting.
- Database backup age, restore test, intended customer/router data source, and why the selected DB is empty.
- Captive portal redirect and purchase/ad entitlement on a real isolated client; ClickPesa provider callback registration and signed end-to-end fulfillment.
- Physical RouterOS peer handshake, RADIUS NAS configuration, and actual customer connectivity.

## Readiness gate

Do not onboard a router until the owner identifies the authoritative DB, the app’s WireGuard subnet/server IP/key fingerprint matches the unchanged live hub, a reviewed host watcher/status path is installed and preflighted, exact UDP firewall/cloud reachability is verified, and a dedicated test router confirms fresh-key handshake plus RADIUS/portal/payment flows. No production state was changed during this audit.
# Local remediation update — 11 December 2026

This update does not supersede the production decision above. The five source blockers have local changes in the isolated audit checkout, but they are not deployed. Production remains NO-GO pending controlled release and live verification.

| Blocker | Local code/test status | Remaining limitation |
|---|---|---|
| Host peer apply failure / false provisioning success | Fixed; failure stops before router config delivery/state promotion. Regression test passes. | Live host agent and production DB state not tested. |
| False/stale online status | Fixed; only fresh router-specific WG handshake can be online evidence; heartbeat/API reachability are liveness only; stale state reconciled offline. Tests pass. | Live host status path and timing require production verification. |
| App/FreeRADIUS network split | Source now shares `WG_NETWORK`; tunnel detection uses that CIDR; stale 10.7 setup/demo/UI/docs examples removed; wildcard RADIUS router client removed. Static tests and Compose parse pass. | Production effective CIDR, key, endpoint and routing have not been changed or verified by this task; preserve live `wg0`. |
| Missing branches on fresh Compose DB | Both Compose files now mount base schema then the existing HQ migration. Static contract test passes. | Actual disposable MySQL fresh-init and upgrade were not completed; this is not yet fully verified. |
| ClickPesa signature over parsed JSON | Exact original bytes captured and verified; malformed/altered requests rejected. Byte-level regression tests pass. | Provider live webhook was not called. |

Validation completed locally: full Jest **42 passed / 1 skipped suites; 303 passed / 3 skipped tests; 0 failed**; focused regressions **9 suites / 56 tests passed**; JS/shell syntax, Compose syntax, frontend production build, and `git diff --check` passed. No production deployment, SSH, database migration, firewall, WireGuard, or router operation occurred. A real MySQL engine fresh-install/upgrade test remains outstanding.
