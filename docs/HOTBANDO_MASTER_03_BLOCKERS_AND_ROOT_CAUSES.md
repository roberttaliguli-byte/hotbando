# HotBando `master_03` — blockers and root causes

Audit target source commit: `07f32a3fd34b598d67d87928d5ce3c201d097e77`. DigitalOcean host `104.248.252.18` was inspected read-only on 11 December 2026. Production checkout HEAD is `58029608c685386b77a5727487afddd85323fb2e`, detached and not the audit target; ten working-tree paths are changed. The image has no revision label; three sampled critical files match the checkout. Only `routes/zeroTouch.js` matches the audited `master_03` hash; `utils/routerProvision.js` and `utils/wireguard.js` differ. Findings distinguish source defects from confirmed production blockers.


## Confirmed production blockers

### HB-P01 — Application WireGuard network and hub identity disagree (CRITICAL)

- **Evidence:** Live `wg0` is `10.60.0.1/24`, UDP 51820. Running app has `WG_NETWORK=10.7.0.0/16`, `WG_SERVER_IP=10.7.0.1`, `WG_PORT=51820`. App/live server public-key SHA-256 fingerprints are `00af95491686da3004a1d28def86dd2a7eb28763043cede29398a471e4384ba3` and `bb0c346e8f81a19e6a2f8a35392b25904a7a8b6ef6132cb1c74bf78415b28c13`. No raw key was printed.
- **Root cause/consequence:** Production app targets a different subnet and server identity. Router configs cannot be assumed to connect to the active hub.
- **Smallest safe correction:** After approval, align app network/server address/public-key setting to verified live host state. Never generate or replace the hub key.

### HB-P02 — Host peer apply/status service is absent (CRITICAL)

- **Evidence:** `wg0` is active with zero peers; host peer directory has zero `.peer` descriptors. `hotbando-wg-apply.path`, `.timer`, `.service` are `not-found`. `/etc/wireguard/.wg-status-result` is an empty root-owned directory with no `status.json`. App UID 1001 has read/write access to the descriptor mount.
- **Root cause/consequence:** The host watcher and status publisher are not installed, so peer reconciliation and status confirmation have no execution path.
- **Smallest safe correction:** Separately authorize and back up a reviewed watcher install, then run its no-change peer-preservation preflight. No install/apply occurred in this audit.

### HB-P03 — Host UDP firewall policy blocks/unverifies WireGuard and RADIUS (HIGH)

- **Evidence:** UFW is active, default incoming deny, and has no allow rules for UDP 51820, 1812, or 1813. Host sockets listen on 51820, 1812, and 1813. DO Cloud Firewall and external UDP reachability were not inspected.
- **Root cause/consequence:** Listening sockets alone do not establish reachability; host policy denies inbound by default. Router handshakes and RADIUS cannot be assumed.
- **Smallest safe correction:** Inspect cloud policy and route first; propose least-privilege UDP rules and test externally only under separate approval.

### HB-P04 — Active FreeRADIUS clients exclude remote MikroTik routers (HIGH)

- **Evidence:** Active host FreeRADIUS service listens on UDP 1812/1813 on all addresses. The active `.conf` client declarations found include only `ipaddr = 127.0.0.1`. No RADIUS request was sent.
- **Root cause/consequence:** The inspected config does not declare a router/VPN client range. Requests from tunnel clients are not verified as authorized.
- **Smallest safe correction:** After agreeing the WG address plan, declare only the exact trusted router range/clients and test an isolated NAS. Do not add wildcard clients.

### HB-P05 — App-selected production MySQL is empty of routers and lacks required schema objects (HIGH)

- **Evidence:** The running app connection selected database `hotbando` on MySQL 8.0.46 (`hotbando-db-1`). It has zero `mikrotiks` rows and relevant tables `locations`, `mikrotiks`; absent are `branches` and `radius_*` views. Only `radius_usage_sessions` exists among `radius%` objects. A separate `hotbando-deploy-db-1` exists but the app does not select it.
- **Root cause/consequence:** The app’s selected database has no router records and does not satisfy the checked-in admin/provisioning/RADIUS schema contracts. The second DB must not be presumed authoritative.
- **Smallest safe correction:** Establish data authority and migration state read-only, then prepare an approved backup-first reconciliation. No data was changed.

### HB-P06 — Production revision cannot be proven and checkout has unreviewed changes (HIGH)

- **Evidence:** Host checkout HEAD is `58029608c685386b77a5727487afddd85323fb2e`, detached, with ten changed paths including deleted `.env.production`; image revision label is empty. SHA-256 matches were confirmed for three sampled files only. Target audit commit is `07f32a3fd34b598d67d87928d5ce3c201d097e77`.
- **Root cause/consequence:** No immutable image revision metadata, and the checkout has uncommitted/untracked changes; complete source-to-image provenance is unknown.
- **Smallest safe correction:** Preserve every working-tree change. For future deploys, use an immutable reviewed image and embed its source commit. Do not clean/checkout the production tree.

## Confirmed source defects and inconsistencies

### HB-01 — Target source can mark a router online after host peer apply failure

- **Severity:** CRITICAL
- **Origin:** `utils/routerProvision.js:493-505`.
- **Evidence:** In audited `master_03`, `addPeerToServer()` returns a result object. `connectRouter()` (`:204-209`) checks `peerResult.success`; `provisionRouter()` (`:497-505`) awaits but discards it, then updates DB state to `status='online'`, `setup_status='configured'`. The live image hash of `utils/routerProvision.js` differs from audit target, so this is **not established as the running production behavior**.
- **Root cause:** The two provisioning entry paths have different result handling. A returned `{success:false}` is not a rejected promise, so the next SQL update runs.
- **Consequence:** Host watcher errors can still produce a configured/online dashboard record and a script with a peer not applied on `wg0`.
- **Smallest correction:** Check `peerResult.success`; do not persist `configured` until peer application has been verified. Keep router operational status offline until the exact public key has a fresh WG handshake.
- **Required regression:** Stub host apply to return failure and assert no configured/online update and no full config delivery.

### HB-02 — Heartbeat is treated as online in source and matching live route file

- **Severity:** HIGH
- **Origin:** `routes/zeroTouch.js:375-439`; `utils/routerStatusMonitor.js:4-31`; `controllers/adminController.js:1216-1235`.
- **Evidence:** Authenticated heartbeat in `routes/zeroTouch.js` updates `last_seen` and sets `status='online'` whenever `setup_status='configured'`; its SHA-256 matches the live image sample. In target source, `routerStatusMonitor.checkStaleRouters()` only logs, while the admin list returns stored status. The monitor/admin files were not separately hash-compared with the image.
- **Root cause:** Heartbeat liveness and WireGuard operational connectivity are conflated in the stored `status`; stale monitoring is observability-only.
- **Consequence:** Internet/HTTPS polling may keep a router online while WG is down, and a router that stopped polling may remain stored as online indefinitely. The dedicated WG-peer endpoint's handshake state can disagree with the dashboard list.
- **Smallest correction:** Separate `last_heartbeat_at`/poll health from `wireguard_online`; compute online from a fresh per-key handshake, with an explicit age threshold, and make stale-state transitions observable/idempotent.
- **Required regression:** Heartbeat with no handshake remains not operational; stale heartbeat transitions offline after the agreed threshold; handshake loss and recovery update the dashboard consistently.

### HB-03 — Source FreeRADIUS WireGuard client network is stale

- **Severity:** HIGH
- **Origin:** `freeradius/clients.conf:20-29`; `utils/wireguard.js:24-28`; `utils/wireguardAllocation.js:26-27`.
- **Evidence:** Source `freeradius/clients.conf` names `10.7.0.0/16`, while `master_03` defaults and live `wg0` use `10.60.0.0/24`. The active host client config inspected in production contains only localhost.
- **Root cause:** The WireGuard application defaults were updated to the DigitalOcean subnet, but the FreeRADIUS client declaration and its comment were not updated. A wildcard default client in `freeradius/mikrotik.secret:3-10` may accept such clients under the shared secret, masking the mismatch while defeating intended source classification.
- **Consequence:** A deployment of the source config would not match `10.60.0.0/24`. In the inspected production config, no router source range was found.
- **Smallest correction:** After confirming the actual production subnet, align the router client range and remove/restrict wildcard clients to only explicit trusted sources. Keep router secrets private and preserve a controlled rollback.
- **Required regression:** FreeRADIUS config test parses expected exact CIDR, rejects wildcard source ranges, and an isolated `radtest` verifies allowed/denied source behavior.

### HB-04 — Fresh Compose schema is missing the `branches` table required by live queries

- **Severity:** HIGH
- **Origin:** `database/schema.sql:117-143`; `controllers/adminController.js:1221-1232`; `models/Location.js:32,63,93`; `docker-compose.yml` and `docker-compose.prod.yml` mount only `database/schema.sql` into MySQL initialization.
- **Evidence:** Fresh schema defines `locations.branch_id`, but does not create `branches`. Admin router list joins `branches`; location model queries also join it. `branches` is created only in separate `database/migrate-hq-management.sql:49-70`.
- **Root cause:** The fresh-install schema/Compose init path and the separate HQ migration are not one coherent initialization contract. Compose does not mount or execute the HQ migration, and migrations are not applied at app startup.
- **Consequence:** A database initialized only from the Compose-mounted schema makes router-list and location queries fail with missing-table errors. The app-selected production DB was also inspected and has no `branches` table.
- **Smallest correction:** Establish an ordered schema+migration bootstrap for new installs, with version tracking, or make queries tolerate the optional table. Validate against a disposable MySQL 8 instance before rollout.
- **Required regression:** Start a clean disposable MySQL from the documented install path; exercise router list and location queries.

### HB-05 — Webhook raw-body signature verification is not guaranteed to use original bytes

- **Severity:** HIGH
- **Origin:** `index.js:85-87, 267`; `routes/webhooks.js:13-27`; `controllers/clickpesaWebhookController.js:148-160`.
- **Evidence:** Global `express.json()` consumes JSON before the `/api/webhooks/clickpesa` route's `express.raw()` middleware. The controller falls back to `Buffer.from(JSON.stringify(req.body))` when `req.rawBody` was not populated. Re-serialization can change whitespace, escaping, and property representation from the signed provider payload.
- **Root cause:** Exact raw bytes are not captured at the global parser boundary, yet HMAC validation depends on them.
- **Consequence:** Valid provider signatures may fail; unavailability can delay payment fulfillment. Unit tests that inject `req.rawBody` directly do not prove the mounted HTTP path.
- **Smallest correction:** Capture raw bytes in the JSON parser `verify` callback only for webhook paths, pass those bytes to the signature verifier, and add an integration test through the mounted Express middleware using whitespace-sensitive JSON.

### HB-06 — Router and WireGuard private material is stored in plaintext MySQL columns

- **Severity:** HIGH (security)
- **Origin:** `database/schema.sql:177-181`; `utils/routerProvision.js:127-139`; `utils/quickSetupWireguard.js:109-135`; `utils/wireguard.js:476-490`.
- **Evidence:** Router private key and PSK columns are `TEXT`; key generation paths bind generated values directly to DB writes. The `utils/encryption.js` wrapper is used for RouterOS management passwords but is not applied to these WireGuard key writes.
- **Root cause:** Secret-at-rest handling is inconsistent across credential classes.
- **Consequence:** A DB read/backup exposure contains private router WireGuard material usable to impersonate peers. This audit did not inspect encryption-at-rest on the actual production volume/backups.
- **Smallest correction:** Design versioned authenticated encryption for router private key and PSK fields using a stable managed key, including backward-compatible reads, controlled re-encryption, backup/key recovery and tests. Do not rotate existing router identities automatically.

### HB-07 — Registration secret is embedded in a RouterOS URL query

- **Severity:** HIGH (security/operations)
- **Origin:** `utils/routerProvision.js:426-427, 455-456`; `nginx/default.conf:20-34`.
- **Evidence:** Generated polling URL puts the shared registration secret in `?secret=...`. Standard Nginx access logging records request lines including query strings unless configured otherwise; router scheduler configuration also stores its URL. App logger query redaction does not redact a reverse-proxy access log.
- **Root cause:** Authentication credential is sent as a URL parameter rather than a request body/header, and proxy logging policy is not tied to the secret transport.
- **Consequence:** Shared enrollment secret can be copied into logs or router configuration exports. No evidence confirms a leak occurred.
- **Smallest correction:** Replace query-secret polling with a per-router credential in a POST body or authenticated header with replay/rate controls; redact/disable secret-bearing proxy logging before enabling it.

### HB-08 — Compose Nginx port/TLS definitions disagree with its mounted config

- **Severity:** HIGH (deployment/security; actual exploitability depends on outside firewall/proxy)
- **Origin:** `docker-compose.yml` and `docker-compose.prod.yml` Nginx service publish `8080:8080` and `8443:8443`; `nginx/default.conf:11-13` listens only on 8080; `config/nginx.conf:8-20` is a separate host-oriented 80/443 config and is not mounted by Compose.
- **Evidence:** The Compose-mounted config contains no `listen 8443` or TLS certificate directives. App port `3000:3000` is also published directly. Certificate volumes exist in Compose but the mounted Nginx config does not use them.
- **Root cause:** Two different Nginx topologies are documented/configured without a single authoritative deployment path.
- **Consequence:** 8443 is published without a configured listener in this container; direct port 3000 can bypass proxy policy if exposed by host firewall. HTTPS may rely on an unverified external TLS terminator.
- **Smallest correction:** Choose and document one TLS termination topology; bind the app to internal Compose networking only unless a reviewed requirement needs host exposure; test public 80/443/8080/8443 from outside after approval.

### HB-09 — Health endpoint can report HTTP 200 when Redis is unavailable

- **Severity:** MEDIUM
- **Origin:** `index.js:406-430`.
- **Evidence:** The handler sets `health.redis='unavailable'` or `'disconnected'` but does not change `health.status`. It chooses status code only from `health.status`, so DB connected + Redis down returns 200. The Compose healthcheck checks only HTTP status.
- **Root cause:** Redis state is reported but not included in readiness decision.
- **Consequence:** Docker can mark the app healthy despite configured Redis being unavailable. This is a false positive, though core sessions use MySQL.
- **Smallest correction:** Define liveness vs readiness explicitly; make service dependencies used by required paths affect readiness and return 503 accordingly, or label optional Redis as degraded consistently.

### HB-10 — Deployment and payment documentation targets stale branch, ports and endpoints

- **Severity:** MEDIUM
- **Origin:** `docs/DEPLOYMENT.md:40-46, 92-102`; `routes/clickpesa.js:14-20`; `index.js:262-283`; Compose files.
- **Evidence:** Guide says clone `master_02`, reports DB host port 3307 and Redis host port 6380, and gives `/api/payments/callback` and `/api/payments/ipn`. Current Compose has no DB/Redis host ports, and current mounted payment endpoints are under `/api/clickpesa` and `/api/webhooks`. Code comments state ClickPesa only; no runtime PesaPal route exists in the application source.
- **Root cause:** Legacy deployment documentation was not reconciled to the `master_03` compose/routes.
- **Consequence:** Operators can deploy an old branch, configure provider callbacks to 404 paths, or assume publicly exposed DB/Redis ports that do not exist.
- **Smallest correction:** Rewrite deployment/payment docs from the exact chosen Compose file and mounted routes; test all documented commands against a disposable stack.

### HB-11 — FreeRADIUS secret/database configuration is text-substituted with unescaped `sed`

- **Severity:** MEDIUM (can become HIGH for arbitrary generated secrets)
- **Origin:** `freeradius/docker-entrypoint.sh:5-20`; `freeradius/mods-available/sql:21-27`; `docker-compose.yml` FreeRADIUS environment.
- **Evidence:** Password and RADIUS secret values are inserted as unescaped replacement text in `sed` expressions. Values containing `/`, `&`, backslash, or delimiter/control characters can corrupt the config or change replacement semantics. DB host/name/login are hard-coded in the SQL module while DB variables are also supplied to the container. `DB_USER` is hard-set to `hotbando` for the FreeRADIUS service and MySQL service, while app's DB user is loaded from `.env`.
- **Root cause:** Template substitution is not escaped and there are duplicated sources for connection fields.
- **Consequence:** Valid production secret values can prevent FreeRADIUS startup or silently mismatch app/DB credentials. Actual `.env` values were not inspected.
- **Smallest correction:** Use a safe config generator/template escaping function, unify DB settings, validate startup with special-character test secrets, and do not print resolved config.

## Configuration mismatches and verified production findings

| Finding | Current evidence | Assessment |
|---|---|---|
| App vs hub WG network | App `10.7.0.0/16`, server `.1`; live `wg0=10.60.0.1/24`. | Confirmed blocker. |
| Server identity | App key fingerprint `00af9549…`; live fingerprint `bb0c346e…`. | Confirmed mismatch; do not rotate hub key. |
| Host watcher/status | Units not-found; zero descriptors; empty status directory with no JSON. | Confirmed blocker. |
| App DB | MySQL 8.0.46 `hotbando`; zero routers; no `branches`, provisioning-session table or RADIUS views. | Confirmed production finding; separate DB container is not the app’s selected DB. |
| UDP path | UFW default deny; no 51820/1812/1813 allow rules. | Host-side blocker; Cloud Firewall/external path unverified. |
| Deployed revision | Detached checkout `5802960…`, ten changed paths; image label blank; only three code hashes matched. | Full deployed revision unproven. |

## Missing implementation vs unverified runtime

- **Missing from source:** PesaPal runtime callback/payment routes; source mounts ClickPesa routes only.
- **Source behavior defect:** peer apply failure handling and online-state handling described in HB-01/HB-02.
- **Still unverified:** DigitalOcean Cloud Firewall, external UDP reachability, full image provenance, active FreeRADIUS SQL query selection, backups/restore, payment-provider configuration and callbacks, and physical RouterOS/customer flow.
- `wg0` is confirmed active and has zero peers. Interface-up does not mean a router is connected.
# Local source remediation follow-up — 11 December 2026

This section records changes in the isolated `/tmp/hotbando-master03-audit` checkout only. No production host, database, WireGuard service, FreeRADIUS service, firewall, router, or deployment was changed. The production findings above remain historical evidence and are not evidence that production now behaves differently.

## Requirement 1 / 2 — provisioning failure propagation and authoritative router status

- **Original source defect:** `provisionRouter()` did not consistently stop on a failed host peer apply, while status and generated-script paths could imply online/configured success before an independently observed router handshake.
- **Correction:** `utils/routerProvision.js` now throws a typed failure when the host peer-apply result is unsuccessful, before state promotion or delivery of the generated router configuration. Successful provisioning persists `offline` until independent WireGuard evidence arrives. `routes/zeroTouch.js` heartbeat handlers update `last_seen` only. `utils/routerLifecycle.js` requires a fresh handshake for the router's own key for online promotion. `utils/wireguard.js`, `utils/routerStatusMonitor.js`, `utils/mikrotik.js`, `utils/routerManager.js`, and `controllers/adminController.js` now fail closed or retain offline when host/handshake evidence is absent or invalid. The generated RouterOS success message says configuration was imported and awaits a verified handshake.
- **Regression evidence:** `tests/provisionPoll.test.js` reproduces a failed host apply and asserts no configuration delivery or successful configured/online transition. `tests/provisioningFlow.test.js` proves heartbeat does not promote. `tests/routerLifecycle.test.js`, `tests/wireguardHandshakeStatus.test.js`, and `tests/routerStatusMonitor.test.js` cover per-router freshness, future/malformed/missing/stale evidence, and stale-online persistence.
- **Result:** FIXED AND TESTED locally. No host-agent request was made to the production host.

## Requirement 3 — WireGuard subnet consistency in source

- **Original source defect:** application address allocation/configuration and FreeRADIUS client restrictions had separate subnet assumptions, including stale `10.7` references and a wildcard MikroTik RADIUS client.
- **Correction:** `freeradius/clients.conf` takes the router client network from `WG_NETWORK`; `freeradius/docker-entrypoint.sh` validates and substitutes the configured IPv4 CIDR; both Compose variants pass the same `WG_NETWORK` default (`10.60.0.0/24`). The wildcard RADIUS client was removed. Tunnel detection now uses the configured subnet (`utils/wireguardAllocation.js`, `routes/mikrotikSetup.js`) instead of `10.7`; the wizard LAN default, collector scan fallback, seed addresses, dashboard hint, and documentation examples were updated to avoid stale `10.7` assumptions. Existing host `wg0.conf`, private/public key material, peers, and live address plan were not touched.
- **Regression evidence:** `tests/freeradiusNetworkConfig.test.js` checks both Compose variants use the shared network and no global client exists; `tests/wireguardAllocation.test.js` covers subnet membership and non-default allocation. Compose parsing was validated for both files.
- **Result:** source-level default and restriction consistency FIXED AND TESTED. Production environment values, server public-key match, reachable endpoint, routing, firewall policy, and actual host state remain REQUIRES LIVE INFRASTRUCTURE VERIFICATION. No key/address/peer was invented or deployed.

## Requirement 4 — fresh Compose initialization omits branch schema

- **Original source defect:** Compose initialized only the base MySQL schema; the separately maintained HQ/branch migration was not mounted in the initialization order, so a fresh database could lack `branches` and related objects.
- **Correction:** `docker-compose.yml` and `docker-compose.prod.yml` now mount the existing migration after the base schema as `02-hq-management.sql`, preserving MySQL init ordering. No production migration was run and no database contents were changed.
- **Regression evidence:** `tests/databaseSchemaInitialization.test.js` asserts both Compose variants mount base then migration, required branch objects exist in those SQL sources, and the initialization contract contains no destructive data rewrite.
- **Result:** compose/migration wiring FIXED AND STATICALLY TESTED. A real disposable MySQL fresh initialization and upgrade run was NOT FIXED/VERIFIED: the environment could not start Docker (socket permission denied), and a temporary local MariaDB bootstrap did not complete cleanly and was removed. Do not treat this as proven engine-level upgrade compatibility. Validate on a disposable MySQL instance before release.

## Requirement 5 — ClickPesa webhook signature verification

- **Original source defect:** signature checking could reconstruct JSON from the parsed object, changing whitespace/key ordering and therefore the bytes that the provider signed.
- **Correction:** `middleware/clickpesaRawBody.js` captures exact JSON request bytes before parsing and rejects oversized bodies; both ClickPesa webhook routes use the captured Buffer; handlers reject absent raw bytes, malformed JSON, and invalid signatures. Existing `x-clickpesa-signature` header and supported provider verification algorithms are retained; no signature bypass or JSON reserialization fallback remains.
- **Regression evidence:** `tests/clickpesaRawBody.test.js` covers signed whitespace, key-order changes, post-signature byte mutation, mounted route capture, and malformed JSON.
- **Result:** FIXED AND TESTED locally.

## Validation and remaining limits

- Focused regression run: 9 suites, 56 tests passed, 0 failed.
- Full Jest run after final subnet fixes: 42 suites passed, 1 skipped; 303 tests passed, 3 skipped, 0 failed.
- Changed JavaScript syntax checks, FreeRADIUS entrypoint `sh -n`, both Compose config parses, frontend production build (including updated router subnet placeholder), and `git diff --check` passed. Frontend build wrote only to temporary output.
- A restricted full-suite attempt was blocked by `listen EPERM`; rerunning with permission for local ephemeral test listeners passed. These listeners were local test infrastructure only.
- Actual disposable MySQL engine-level fresh-install/upgrade verification remains incomplete. Production runtime verification of the five fixes is also outstanding by design.
- No commit, push, deployment, production SSH, production DB migration, or router operation was performed.
