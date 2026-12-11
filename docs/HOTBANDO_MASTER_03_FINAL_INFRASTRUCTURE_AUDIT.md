# HotBando `master_03` — final infrastructure audit

**Audit scope:** source and deployment configuration at `master_03` commit `07f32a3fd34b598d67d87928d5ce3c201d097e77`, plus read-only inspection of DigitalOcean host `104.248.252.18` on 11 December 2026. **No production changes, deployments, migrations, or router operations were performed.**

## Executive finding

Read-only inspection confirms a live DigitalOcean Docker deployment and a TLS-valid health endpoint, but also blocking runtime inconsistencies: app WireGuard network `10.7.0.0/16` versus live `wg0=10.60.0.1/24`; different server public-key fingerprints; no WG peers, peer descriptors, watcher units or status JSON; zero router rows and missing schema objects in the application-selected MySQL database; and no inbound UFW rules for UDP 51820/1812/1813. The production checkout is detached at `58029608c685386b77a5727487afddd85323fb2e` and has ten modified/deleted/untracked paths, including a deleted `.env.production`; these were left untouched. Container revision labels are absent, so the full deployed image revision is not proven. **Production readiness is NO-GO.**

## Verified production snapshot — 11 December 2026

| Area | Observed evidence |
|---|---|
| Host and application | Ubuntu 24.04.5; Docker active. App container `hotbando-app-1` is healthy, runs as UID/GID 1001, exposes internal port 3000 only. Live checkout HEAD is `58029608c685386b77a5727487afddd85323fb2e`, detached HEAD, with ten working-tree path changes. Image revision label is blank. Three sampled critical files in the image match the checkout by SHA-256; this is not a complete image provenance proof. |
| Edge | `hotbandowifi.online` resolves to `104.248.252.18`; HTTPS `/health` returned HTTP 200 with certificate verification success. Certificate CN is `hotbandowifi.online`, issued by Let's Encrypt, valid 10 Dec 2026 through 10 Mar 2027. Docker Nginx publishes 80/443 and the active config listens on both. |
| Containers and services | Running: app, Nginx, Redis, MySQL (`hotbando` project) and a separate MySQL (`hotbando-deploy` project). FreeRADIUS is a host systemd service, active. Host `wg-quick@wg0` is active/enabled. Host Nginx/MySQL/Redis systemd units are inactive because those services are containerized. |
| App database | App runtime selects `DB_HOST=db`, `DB_NAME=hotbando`; app-connected DB is MySQL 8.0.46 in `hotbando-db-1`. It contains zero `mikrotiks` rows. Relevant app tables include `locations` and `mikrotiks`; absent: `branches` and the expected `radius_*` views. Only `radius_usage_sessions` exists among `radius%` schema objects. Duplicate nonempty WG-IP group count is zero (there are no router rows). A separate MySQL container exists but is not selected by the running app configuration. |
| WireGuard | Active `wg0` address `10.60.0.1/24`, UDP 51820, zero peers and zero peer descriptors. App runtime has `WG_NETWORK=10.7.0.0/16`, `WG_SERVER_IP=10.7.0.1`, `WG_PORT=51820`; `SERVER_PUBLIC_HOST=hotbandowifi.online`, `SERVER_PUBLIC_IP` unset. App configured key fingerprint `00af95491686…`; live key fingerprint `bb0c346e8f81…`. Fingerprints are SHA-256 of normalized public-key text without its trailing newline; the live `wg show` key was repeated three times and matched the public key derived in memory from the existing config private key. Raw public key/private key was not printed. Host peer directory is mode 700, UID/GID 1001, accessible read/write to app UID 1001. |
| Host apply/status | `hotbando-wg-apply.path`, `.timer`, `.service` are not installed. `/etc/wireguard/.wg-status-result` is an empty directory, mode 755, root-owned; `status.json` is absent. The app bind mount sees that directory read-only. |
| Firewall/RADIUS | UFW active, default deny incoming; no allow rules for UDP 51820, 1812 or 1813. DigitalOcean Cloud Firewall and external UDP reachability remain unverified. FreeRADIUS listens on `0.0.0.0:1812/1813` and `[::]:1812/1813`; active client declarations found in `.conf` files include only `127.0.0.1`. |

The live checkout status paths were: deleted `.env.production`; modified `.gitignore`, `config/nginx.conf`, `docker-compose.prod.yml`, `nginx/default.conf`, `scripts/hotbando-wg-apply`, `scripts/install-wg-watcher.sh`; and untracked `config/default.conf`, `docker-compose.prod.yml.bak-before-port-close`, `tests/wgApplyFailure.test.js`. Only path names were inspected. No production checkout changes were made.

### Sampled source-to-image hashes

| File | `master_03` audit checkout SHA-256 | production checkout / container SHA-256 | Result |
|---|---|---|---|
| `utils/routerProvision.js` | `3d97be079176bbaf44e223d5e02860f853ce7e4491cdb4612ed10e003aa9e617` | `e182ea9ec91a4259138c162b9df8aba7c48d18d48b5defbf290683fa32e4fbe6` | Different; target-source provisioning behavior is not asserted to be deployed. |
| `utils/wireguard.js` | `aaf2ba3c9978a96d68cb660f37275d76ec4d6c8d0bbb7080d00a32c13f805847` | `6a1528e13c73e884c94889ecd23d741983179330f0ccbdfcb456f5b95b4b0e7a` | Different. |
| `routes/zeroTouch.js` | `85373d7579615a90726824e6be691d8e21151d502d4adef671b1848416e2a7d6` | `85373d7579615a90726824e6be691d8e21151d502d4adef671b1848416e2a7d6` | Match; source heartbeat behavior is present in sampled live file. |

Hashes identify code, not credentials. The audit does not infer that all other image files match the host checkout.

The authoritative architecture remains DigitalOcean Ubuntu, Docker Compose, Node/Express, MySQL, Redis, Nginx, FreeRADIUS, the existing Linux WireGuard `wg0`, and MikroTik RouterOS. Supabase, PostgreSQL, Render, and Cloudflare temporary tunnels are not dependencies in `master_03`.

The separate `pure_hotbando` checkout was also inspected read-only as requested. It is on `codex/routeros-bridge-port-recovery-20261208`, HEAD `f99fbf4`, and has multiple modified/untracked paths. Its WireGuard status code includes a per-public-key fresh-handshake check (180-second age threshold). This is a candidate design concept only; that repository is experimental and dirty, so no code was copied or treated as production authority.

## Evidence boundaries

| Evidence class | What was established |
|---|---|
| Current source | Branch `master_03`, commit `07f32a3fd34b598d67d87928d5ce3c201d097e77`; source and Compose files inspected. |
| Local validation | Both Compose files parse with temporary dummy-only environment values. Full Jest result is recorded in `HOTBANDO_MASTER_03_AUDIT_TEST_REPORT.md`. |
| Current production runtime | Read-only SSH/Docker inspection completed; see the verified snapshot above. |
| Image provenance | Checkout HEAD is `58029608c685386b77a5727487afddd85323fb2e` on detached HEAD with ten changed paths. The image has no revision label. Three sampled source files match checkout hashes; full image-to-source provenance remains unverified. |

## Intended component and data flow

```mermaid
flowchart LR
  Admin[Admin and customer browsers] --> Nginx[Nginx reverse proxy]
  Nginx --> App[Express app :3000]
  App --> MySQL[(MySQL 8 / InnoDB)]
  App --> Redis[(Redis)]
  App -->|public peer descriptors + apply marker| Watcher[Ubuntu HotBando watcher]
  Watcher -->|wg syncconf| WG[Existing Linux wg0]
  WG <-->|UDP 51820; tunnel peer| Router[MikroTik RouterOS]
  Router -->|HTTPS poll + heartbeat| App
  Router -->|RADIUS auth/accounting UDP 1812/1813| Radius[FreeRADIUS]
  Radius --> MySQL
  Router -->|HotSpot redirect| Portal[HotBando captive portal]
  Portal --> App
  App <--> ClickPesa[ClickPesa API/webhooks]
```

The app should own router records and public peer descriptors. The Ubuntu host should own `wg0.conf`, kernel peer state and the server private key. The host watcher is the privileged boundary. The app uses the host's public status JSON to validate identity and handshake state. That is the source architecture, not proof the production host currently has those components installed.

## Component inventory and consistency matrix

| Component | Source expectation | Documentation expectation | Current production evidence | Assessment |
|---|---|---|---|---|
| App | Node/Express on internal port 3000, MySQL/Redis. | Deployment guide still instructs `master_02` and documents outdated DB/Redis ports and payment callback paths. | Healthy app; `/health` 200. Checkout HEAD `5802960…`, detached with working-tree changes; no image revision label. | **Responding, but image provenance is not fully established and source tree contains unreviewed changes.** |
| Docker/Nginx | Audited Compose describes app, MySQL, Redis, FreeRADIUS, Nginx and backup. | Docs and source Compose differ. | App/MySQL/Redis/Nginx containers active; separate deployment MySQL also active. Nginx publishes/listens 80/443. FreeRADIUS is host systemd. App port 3000 is not host-published. | **Actual topology differs from documented/source assumptions.** |
| MySQL | App selects `db`/`hotbando`; schema and migrations must supply app tables and RADIUS views. | Docs imply broader initialization. | MySQL 8.0.46; zero routers. `branches` and required `radius_*` views absent. | **Selected database is empty of routers and structurally incomplete for source queries/integrations.** |
| WireGuard | App defaults `wg0`, `10.60.0.0/24`, server `.1`, UDP 51820; identity status must agree. | Watcher/status flow documented as host-managed. | Live subnet `10.60.0.1/24`; app env `10.7.0.0/16` / `.1`; key fingerprints differ; zero peers/descriptors; watcher units absent; no status JSON. | **Provisioning must remain blocked until address/key/status/apply path is reconciled.** |
| FreeRADIUS | Host service; source expects SQL views and router clients over the VPN. | Documentation refers to 10.7/16. | Active host service listens 1812/1813 all-interface; client files declare only localhost; app DB lacks `radius_*` views; UFW has no UDP allow rules. | **Router RADIUS path is not ready; no request/accounting evidence exists.** |
| MikroTik | Router registration is secret-gated; two-minute HTTPS poll/heartbeat scripts; config returned by zero-touch routes; heartbeat updates DB status. Separate WireGuard fleet status uses a per-public-key handshake. | Router onboarding claims online/complete after generated configuration in places. | No physical router accessed, per instruction. | **Heartbeat behavior is present in the source hash shared by the live image; package delivery path differs from audit target and was not proven identical.** |
| Nginx/TLS | Audited source Compose mounts `./nginx` and its default config listens on 8080; source topology differs from live. | Docs describe multiple topologies. | Live Nginx container publishes and listens on 80/443; public HTTPS certificate validates and `/health` is 200. | **Live edge path is confirmed for HTTP health; full API and callback behavior remain unverified.** |
| Redis | Compose starts Redis; app reports its dependency health separately. | Docs describe Redis for cache/session support. | `hotbando-redis-1` is running and Docker reports healthy. `/health` returns 200; the health handler can still return 200 when Redis is unavailable. | **Currently healthy in Docker; readiness semantics remain a source defect.** |
| Payments | ClickPesa routes: `/api/clickpesa/*`, `/api/webhooks/clickpesa`; reconciliation is called by `utils/expiryScheduler.js`. | Deployment docs still show `/api/payments/callback` and `/ipn`, and Pesapal settings. | Provider keys, callback registration and live transactions not inspected. | **Docs point to unmounted callback paths; no production provider verification. Raw-body webhook concern below.** |

## End-to-end traces

### Router registration and provisioning

1. `routes/zeroTouch.js` gates enrollment requests using the registration secret and calls `utils/routerProvision.js`.
2. `resolveRouter()` resolves/creates by physical serial; the derived router ID is stored in MySQL.
3. `registerRouter()` allocates an IP and generates router WireGuard keys, storing the router private key and preshared key in `mikrotiks`.
4. Owner approval in `connectRouter()` calls `addPeerToServer()`, checks its `success` value, then marks the row `configuring`/offline.
5. A later poll calls `provisionRouter()`. That path calls `addPeerToServer()` but ignores its `{success:false}` result, then sets `status='online'` and `setup_status='configured'` before returning the script. This is a deterministic source defect: a watcher failure can be reported as a configured router.
6. Router heartbeat marks configured rows online based on authenticated HTTP heartbeat. It does not verify a WireGuard handshake.
7. Fleet peer status does require a recent handshake for the matching public key, but `GET /api/admin/routers` returns the stored `status` field. The dashboard can therefore disagree with the WireGuard peer endpoint.

### WireGuard

The intended path is `utils/wireguard.js` → descriptor under `/host-wireguard-peers` → apply marker → host `scripts/hotbando-wg-apply` → `wg syncconf` → status JSON → app validation. The mount is writable by app UID 1001, but watcher systemd units are absent and no descriptors/status JSON exist. The app points to the wrong network and a different server identity fingerprint. `wg0` is active but has no peers. The application’s status checks therefore have no valid host status to consume, and production peer creation cannot complete safely.

The app stores router private keys and preshared keys in MySQL text columns, while only DB router management passwords go through `utils/encryption.js`. No production encryption-at-rest posture for WG secrets was verified. Treat the DB backup/access boundary as containing live router secrets.

### RADIUS and HotSpot

`utils/routerManager.js` configures router RADIUS using the shared secret and server endpoint. In production FreeRADIUS is host-managed and listens on UDP 1812/1813, but active client configuration found only `127.0.0.1`; UFW defaults to deny incoming and has no UDP allow rules. App runtime uses the 10.7/16 WG range, but live wg0 is 10.60/24. The selected app DB lacks the source-expected `radius_*` views. No RADIUS packets were sent, so access/reject/accounting behavior was not exercised.

### Payment and entitlement

Customer package payment is initiated through ClickPesa controllers; the newer webhook endpoint records events, verifies an HMAC/checksum or queries ClickPesa, then calls transactional fulfillment. The periodic reconciler is reached through the expiry scheduler. However, the global JSON parser runs before the `express.raw()` webhook route; the handler then falls back to `JSON.stringify(req.body)` if exact raw bytes were not captured. This is not the original signed byte sequence and can break HMAC validation. The current tests need an actual mounted-route signature test with whitespace-sensitive raw payload. No provider request or real payment was made.

## Immediate next steps

See `HOTBANDO_MASTER_03_BLOCKERS_AND_ROOT_CAUSES.md` for ranked findings and `HOTBANDO_MASTER_03_RECONCILIATION_PLAN.md` for the dependency-ordered safe correction and verification sequence. DigitalOcean Cloud Firewall state, external UDP reachability, full image provenance, active FreeRADIUS SQL module selection, payment-provider configuration, backups/restore, and physical-router acceptance remain unverified.
# Local code follow-up — 11 December 2026

The production snapshot above remains unchanged and remains **NO-GO** until its outstanding infrastructure discrepancies are verified and corrected through a separately approved release. In isolated source only, five blockers received local remediation and regression coverage:

1. Provisioning now propagates failed host peer application before marking/delivering success; online status requires fresh router-specific WireGuard handshake evidence. Heartbeats and RouterOS API reachability no longer independently claim WG online state; stale online rows are reconciled to offline from host peer status.
2. Application and FreeRADIUS source network configuration now share `WG_NETWORK` (source default `10.60.0.0/24`); tunnel detection, setup defaults, collector fallback, sample data, dashboard hint, and documentation no longer carry active legacy `10.7` assumptions. FreeRADIUS no longer has a wildcard router client. This does not establish the production app's effective environment, server key identity, endpoint, UDP reachability, or route.
3. Both Compose variants mount the existing base SQL schema followed by the existing HQ/branch migration for fresh initialization. Static tests validate ordering; a real MySQL fresh/upgrade test remains incomplete because Docker was unavailable and local MariaDB bootstrap failed to finish.
4. ClickPesa captures and verifies exact request bytes, rejecting malformed/altered bodies while preserving the existing signature contract.

Local validation: focused suite 9/9 suites and 56/56 tests; full suite 42 passed, 1 skipped, 303 tests passed, 3 skipped, zero failures; changed JavaScript syntax, shell syntax, Compose syntax, frontend production build, and `git diff --check` passed. No production changes, migrations, deployments, or router operations occurred. Source changes are uncommitted and unpushed.

**Production status:** these code changes are not deployed; live DigitalOcean/WireGuard/FreeRADIUS/database/firewall state and the previously observed key/network/schema discrepancies still require a controlled infrastructure verification. Engine-level migration compatibility is also still open.
