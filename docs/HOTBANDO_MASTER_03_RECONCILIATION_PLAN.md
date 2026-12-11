# HotBando `master_03` — reconciliation and release plan

This is a plan only. Production was inspected read-only on 11 December 2026. No files/configuration, database, Docker service, firewall, WireGuard interface, peer, or router was changed. Preserve the DigitalOcean checkout at detached HEAD `58029608c685386b77a5727487afddd85323fb2e` with ten dirty paths; do not clean, checkout, or overwrite it.

## Verified starting state

- Host: Ubuntu 24.04.5, DigitalOcean `104.248.252.18`.
- Running app: Docker container `hotbando-app-1`, internal port 3000; Nginx container publishes 80/443; `/health` is HTTP 200 over valid TLS.
- Runtime source identity: checkout HEAD `5802960…`, detached and modified; image revision label empty. Three sampled files match checkout. Not proven to be `master_03` commit `07f32a3…`.
- App database: `hotbando-db-1`, MySQL 8.0.46, schema `hotbando`, zero routers; missing `branches`, `radius_*` views. A separate `hotbando-deploy-db-1` is present but is not app-selected.
- `wg0`: active `10.60.0.1/24`, UDP 51820, zero peers. App runtime points at `10.7.0.0/16`/`10.7.0.1`; app/server public-key fingerprints differ.
- No peer descriptors or watcher units; no status JSON. App UID has access to the descriptor mount.
- UFW default deny incoming; no UDP allow for 51820/1812/1813. FreeRADIUS active/listening, but active client config found only declares localhost. DO Cloud Firewall remains unknown.

## Ordered correction plan and gates

### 0. Preserve and identify production state

1. Record immutable container image IDs, Compose labels/config paths, checkout commit, working-tree path list, and SHA-256 of all app files used by the image. Do not read `.env.production` values or revert its deleted state.
2. Identify who owns the ten checkout changes and the purpose of the separate `hotbando-deploy` DB. Confirm intended DB authority with the owner; compare aggregate/schema metadata only.
3. Take and verify encrypted backups through the existing approved backup process before any later mutation.

**Gate:** owner confirms the authoritative app checkout, image and database; backups are restorable. Stop if production changes are unexplained.

### 1. Reconcile app-to-hub WireGuard identity

1. Read-only capture `wg0` address, port and public-key fingerprint. Keep the live server key and config unchanged.
2. Prepare an app configuration change aligning `WG_NETWORK`, `WG_SERVER_IP`, `WG_PORT`, `WG_SERVER_PUBLIC_KEY`, and router endpoint to live hub values. Use the existing host public key; never regenerate it.
3. Validate CIDR allocation, reserved addresses, existing routes, DB uniqueness and FreeRADIUS subnet expectations before rollout.

**Gate:** application status validation accepts the existing host identity; a disposable environment creates no descriptor and no peer unless separately authorized.

### 2. Restore the peer-apply/status contract

1. Review source and unit files against installed production checkout changes. Back up any existing host files before installation.
2. Run repository watcher peer-preservation preflight in a staging clone of the host filesystem/config; require it to preserve every live peer and AllowedIP.
3. Install the reviewed watcher and systemd units only with a separate explicit maintenance approval. Publish status JSON safely inside `/etc/wireguard/.wg-status-result`; do not replace the directory.
4. Verify status file freshness and contents through the read-only app bind mount.

**Gate:** units healthy, no existing peer changes, status identity matches wg0. This audit found no existing peers, but future preflight must still recheck.

### 3. Reconcile database authority and schema

1. Establish why app DB has zero router records and whether the separate deployment DB contains expected production state; only aggregate/schema metadata in review phase. Never copy/restore automatically.
2. Compare schema and migration ledger against app models. Production is missing `branches`, `radius_*` views. Determine exact intended migrations and dependencies from source.
3. Test all migrations on an encrypted sanitized backup/disposable MySQL 8 instance; check duplicate IPs, uniqueness and rollback before any production application.

**Gate:** owner explicitly identifies target database; approved backup + tested migration sequence; application read-only checks pass.

### 4. Restore RADIUS source/network/data path

1. Determine actual active FreeRADIUS module/query path and SQL connection configuration without disclosing secrets.
2. Define router source CIDRs after WG network is fixed; add only least-privilege client declarations. Resolve UFW and DO Cloud Firewall policy separately.
3. Prepare the required `radius_*` SQL views on a test DB and validate accounting schema.
4. Test Access-Request, reject, Access-Accept, Accounting Start/Interim/Stop from an isolated router.

**Gate:** source is authorized, host and cloud network paths are verified, DB SQL objects exist, and accounting reconciles.

### 5. Correct source lifecycle/status and payment paths

1. Fix target-source `provisionRouter()` so a failed host apply cannot persist configured/online or deliver the full router package. Check the actual production file first because its hash differs from target.
2. Treat heartbeat/poll and WireGuard handshake as separate state; derive online from fresh exact-public-key handshake. Ensure the admin list and per-peer endpoint agree.
3. Capture raw HTTP bytes before JSON parsing for ClickPesa signature checks; verify mounted endpoint and provider callback configuration in sandbox. Clarify unsupported PesaPal docs/routes.
4. Protect WG private keys and PSKs at rest and replace URL-query shared credential flow in a backward-compatible, separately reviewed change.

**Gate:** tests cover failure/retry, stale heartbeat/handshake loss/recovery, mounted webhook bytes, and secret redaction.

### 6. Resolve deployment/runtime reproducibility

1. Select one authoritative Compose topology and reconcile docs against actual Nginx 80/443 reverse proxy, internal app 3000, MySQL, Redis and host FreeRADIUS.
2. Do not use the dirty production checkout as the deploy source. Build from a clean, reviewed commit in CI; embed commit and image digest labels; preserve all existing host changes.
3. Confirm app-only image and Compose changes in staging. Keep MySQL/Redis private; test external exposure and TLS.

**Gate:** full test suite, Compose render, immutable image provenance, migration checks and rollback artifacts pass.

### 7. Controlled router/customer acceptance (separate approval)

Use a dedicated test RB2011UiAS-2HnD / RouterOS 7.19. Verify registration, one unique peer, exact AllowedIPs, live WG handshake, heartbeat/poll distinction, RADIUS auth/accounting, captive portal redirect, sandbox ad/payment fulfillment, expiry and disconnect/reconnect. Do not use a production router until owner approval.

### 8. Release and rollback

Deploy only after the above gates and a separate owner approval. Roll back the application image/config first. For DB changes, use tested reverse migrations or restore only under explicit authorization; never overwrite production DB automatically. For WG, preserve the existing server key/config and unrelated peers; disable only the HotBando apply trigger if safe and restore backed-up watcher files. Router rollback requires a captured export and separate owner approval.

## Acceptance criteria

| Area | Pass criteria |
|---|---|
| Provenance | Running immutable image identifies source commit and matches reviewed source. |
| Database | Owner-confirmed DB contains complete schema/migration ledger; no duplicate WG allocations; intended router records verified. |
| WireGuard | App network/server IP/port/key matches the unchanged live host; watcher/status pass; peer preflight preserves all peers; test peer has fresh handshake. |
| Firewall | UFW and DO Cloud Firewall independently permit only intended UDP traffic; external tests prove it. |
| RADIUS | Active router client range is least-privilege; expected views exist; isolated auth/accounting passes. |
| Router state | Dashboard status derives operational connectivity from fresh handshake; heartbeat alone is not online. |
| Payments/portal | Mounted callback signature is verified on raw bytes; sandbox fulfillment and unauthenticated captive portal are end-to-end proven. |
| Recovery | Backup restore test, router/hub restart recovery and secret-redaction tests pass without changing existing hub identity. |
# Local implementation status — 11 December 2026

The ordered plan above remains the production sequence; this section records what source work now exists in the isolated `master_03` checkout. It has not been deployed.

1. **Provisioning/status guard:** implemented in `utils/routerProvision.js`, `routes/zeroTouch.js`, `utils/routerLifecycle.js`, `utils/wireguard.js`, `utils/routerStatusMonitor.js`, `utils/mikrotik.js`, `utils/routerManager.js`, and `controllers/adminController.js`. Host apply failure fails closed; setup stays offline pending the per-router handshake; stale/unverified status cannot remain online. Regression tests passed.
2. **Network single-source contract:** Compose supplies the same `WG_NETWORK` to the app and FreeRADIUS; the FreeRADIUS client template uses that value and rejects malformed CIDRs. Tunnel detection now checks the configured subnet, and setup/demo/UI/documentation examples no longer assume `10.7`. Wildcard RADIUS router access removed. Existing production `wg0` was not modified; live environment and public key still need operator-backed reconciliation before deploy.
3. **Database initialization:** both Compose files now mount the existing migration after the base schema under ordered init filenames. Static tests pass. Before production release, prove fresh initialization and upgrade on disposable MySQL and review its logs/schema; do not run production migrations as part of this work.
4. **ClickPesa:** global JSON parsing captures original bytes in `middleware/clickpesaRawBody.js`; webhook controllers validate signature against original bytes and reject malformed/altered bodies. Byte-level tests pass.
5. **Validation:** focused regressions 9 suites/56 tests pass; full backend suite 42 passed, 1 skipped suites and 303 passed, 3 skipped tests, 0 failures. Syntax, Compose parsing, frontend build, and whitespace checks passed.

**Next gate:** complete the disposable MySQL engine-level fresh/upgrade test; review final diff; then separately authorize release planning. Deployment and live verification remain explicitly outstanding. No production SSH, migration, configuration, router change, commit, or push was performed.
