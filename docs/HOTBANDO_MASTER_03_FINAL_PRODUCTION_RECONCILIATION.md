# HotBando master_03 — Final Production Reconciliation

**Assessment date:** 11 December 2026
**Checkout:** `/tmp/hotbando-master03-audit`
**Branch / source HEAD:** `master_03` / `07f32a3fd34b598d67d87928d5ce3c201d097e77`
**Production host inspected:** DigitalOcean `104.248.252.18`

## Decision

**NO-GO for production provisioning.** The local MySQL 8.0.46 initialization and upgrade paths now pass the tests below. Production still has a different WireGuard network and server identity configured in the application, no peer-apply watcher or current status file, no MikroTik RADIUS client in the active host FreeRADIUS configuration, missing database objects, and no verified inbound UDP firewall path. There are zero live WireGuard peers and zero router rows in the application database, so no end-to-end router test is possible from the current state.

This was a read-only production inspection. No production database, host, firewall, WireGuard interface, FreeRADIUS service, or MikroTik was changed. The MySQL tests used isolated `mysql:8.0.46` containers with `--network none`, tmpfs database storage, and throwaway credentials; those containers were removed afterward. No changes were committed, pushed, or deployed. Pre-existing working-tree changes were retained.

## 1. Architecture observed

```mermaid
flowchart LR
  R[RouterOS MikroTik] <-->|WireGuard UDP 51820| W[DigitalOcean wg0]
  R -->|RADIUS UDP 1812/1813 over VPN| F[Host FreeRADIUS]
  A[HotBando app container] -->|MySQL 3306| DB[(MySQL hotbando)]
  A -->|public peer descriptor + apply marker| P[/host-wireguard-peers/]
  P --> H[Host hotbando-wg-apply watcher]
  H -->|wg syncconf| W
  H -->|status.json| S[/wg-status-result mount/]
  S --> A
```

The repository’s master_03 peer-management architecture is a shared descriptor directory plus a privileged host watcher. It is not the separate HTTPS host-agent API architecture used in another HotBando repository. The application writes one peer descriptor; the host watcher validates and applies it to `wg0`, then publishes public status including per-peer handshakes. The app does not need the server private key.

The DigitalOcean host has active `wg0` and host FreeRADIUS services. The application and MySQL are in Docker. The app container has a route to the WireGuard subnet via its Docker gateway; IPv4 forwarding is enabled and Docker has a MASQUERADE rule for the app bridge. This confirms a configured host route path only. With no peers, it does not prove packet delivery or a handshake.

## 2. WireGuard reconciliation

The live interface is the authority for this review. Key material was not displayed; key comparison uses SHA-256 fingerprints of the public-key text only.

| Setting | Application runtime | Live DigitalOcean host | Result |
|---|---|---|---|
| Interface | `wg0` | `wg0`, UP | Match |
| Network | `10.7.0.0/16` | `10.60.0.0/24` | **Mismatch** |
| Server interface address | `10.7.0.1` | `10.60.0.1/24` | **Mismatch** |
| Listen port | UDP `51820` | UDP `51820`, socket listening | Match |
| Server public-key identity | fingerprint `00af95491686da3004a1d28def86dd2a7eb28763043cede29398a471e4384ba3` | fingerprint `3e5f930ac46eb8f59d594409d6f1a9d0361a1ed3143efd4ff7c301c52951ce07` | **Mismatch** |
| Router endpoint host | `hotbandowifi.online` | Resolves to `104.248.252.18` | DNS points to inspected host |
| Live peers / AllowedIPs | Application database has 0 router rows | 0 peers, 0 AllowedIPs, 0 positive handshakes | No current peer to verify |
| Peer descriptor directory | App expects `/host-wireguard-peers` | Bound to `/etc/wireguard/hotbando-peers`, empty | Path and write permission align; watcher absent |
| Status source | App reads `/var/run/hotbando/wg-status-result` and supports a directory containing `status.json` | Bound read-only from `/etc/wireguard/.wg-status-result`; host source is an empty directory | **No current status JSON** |
| Apply mechanism | Repository contains watcher and units | `hotbando-wg-apply` binary and all apply units are absent | **No host-side peer application** |

The host WireGuard configuration remains root-owned mode `600`; its contents were not read. The peer directory is mode `700`, UID/GID `1001:1001`, matching the app’s non-root UID/GID; the app can write to the descriptor mount. The status mount is intentionally read-only to the app.

The current app network and server address cause allocation and generated RouterOS configuration to target `10.7.0.0/16` and `10.7.0.1`, while the live hub uses `10.60.0.0/24` and `10.60.0.1`. The configured app server-key fingerprint also differs from the live identity. `validateHostIdentity()` fails closed on network/address/key differences; current status cannot pass identity validation. Do not generate a new server key or change the live `wg0` address to resolve this.

The source allocator reserves the configured server IP, network/broadcast addresses, configured reserved IPs, database IPs, descriptors, and status-file AllowedIPs. The production inventory currently reports no router rows, peers, or AllowedIPs. Before assigning any future router address, verify the production database, descriptors, live AllowedIPs, and other host routes again. This review does not allocate a router IP.

## 3. Database proof and changes

### Disposable MySQL 8.0.46 results

Tests used the exact `mysql:8.0.46` image. MySQL readiness was verified with an authenticated TCP `SELECT VERSION()` after initialization, not `mysqladmin ping` or the temporary initialization socket.

| Test | Result |
|---|---|
| Fresh Compose-order initialization: schema → HQ migration → RADIUS views | PASS; `branches` and all five views present |
| Upgrade from `database/schema.sql` with a disposable pre-existing location row | PASS; HQ migration applied twice, row preserved |
| `database/migrations/*.sql` in lexical filename order | PASS twice, including the WireGuard IP uniqueness migration |
| WireGuard generated column and unique index | Present after migration; repeat run passed |
| Canonical RADIUS view SQL | Applied twice; all five views query successfully |
| Application `Location.getAllWithStats` query shape | PASS against the upgraded schema |
| Reads from `radius_radcheck`, `radius_radreply`, `radius_radacct`, `radius_radcheck_simple`, `radius_active_sessions` | PASS |

The uniqueness migration initially failed on MySQL 8.0.46 because `information_schema.GENERATION_EXPRESSION` represents the string literal with an `_utf8mb4` introducer and escaped quote bytes. Its old normalization removed whitespace/backticks only and rejected the identical generated expression from `schema.sql`. The local migration now removes those metadata-only tokens before comparing expressions. The upgrade test then passed twice. This is a newly confirmed database regression, so the correction is in scope.

The two RADIUS view SQL files had conflicting definitions: one used `Crypt-Password` and customer-only eligibility; the other used `Cleartext-Password` and included resellers. The migration utility and FreeRADIUS deployment could therefore install different behavior. The local working tree now uses `freeradius/sql-views.sql` as the single source (the database path is a symlink), and `database/migrate-radius.js` uses `CREATE OR REPLACE VIEW` without dropping working views first.

Both Compose files now mount that SQL as `/docker-entrypoint-initdb.d/03-radius-views.sql`, after the schema and HQ migration. A fresh-volume test with all three scripts passed.

### Production database facts

Using the running app’s existing database connection, the server reports MySQL `8.0.46`. The application database contains the `mikrotiks` and `radius_usage_sessions` base tables, but no `branches` table and none of the five `radius_*` views. The `mikrotiks` row count is zero. No record values were read.

**Important:** MySQL’s `/docker-entrypoint-initdb.d` scripts run only when the data directory is initialized. Adding a Compose mount does not upgrade an existing production volume. The production schema therefore remains unchanged until a separately approved, backed-up database upgrade is performed. The repository also has no startup migration runner that applies every SQL file in `database/migrations`; its scripts are currently manual. Do not infer that the local Compose fix has repaired production.

## 4. Host watcher and status lifecycle

### Repository contract

- Descriptor format: router ID, tunnel IP, router public key, optional PSK, tab-separated; one `.peer` file per address.
- `scripts/install-wg-watcher.sh` installs `/usr/local/bin/hotbando-wg-apply`, the service, path, and timer; it prepares the status file and peer directory, checks a peer-preservation preflight, enables triggers, then applies.
- The path unit watches descriptor changes and `.apply`; the 60-second timer is a missed-event fallback.
- The watcher takes a file lock, builds the managed peer block, snapshots live peers, refuses peer/AllowedIP loss or changes, backs up `wg0.conf` before replacement, uses `wg syncconf` when `wg0` is already up, and publishes a status JSON. It does not print private keys.
- Status validation requires a fresh identity/status file and matching interface, address/network, port, and server public key. Per-router online status requires a fresh key-specific handshake; a heartbeat is not a substitute. The source thresholds are 180 seconds for status freshness and handshake freshness.

### Production state and lifecycle gaps

- No `hotbando-wg-agent.service`, watcher binary, apply service, path unit, or timer is installed. There are no peer descriptors.
- `/etc/wireguard/.wg-status-result` is an empty directory. The app mount is read-only and the source code correctly resolves a directory to `status.json`, but that file does not exist because the watcher is absent.
- The local repository does not include `scripts/hotbando-wg-agent.js`; master_03’s peer API depends on the watcher file handoff, not an HTTPS agent.
- The source watcher deliberately blocks an apply that would remove a live peer absent from descriptors. This protects existing peers, but it also means descriptor deletion alone is not a complete automated revocation/stale-peer cleanup mechanism. A future explicit, audited revocation path is required; do not bypass the preservation guard.
- The installer couples unit installation, trigger activation, and an apply. It does not offer an install-only/preflight-only mode. It must not be run casually on production; use an approved maintenance plan with backups and the verified live identity first.

## 5. FreeRADIUS and MikroTik path

### Confirmed

- Host `freeradius` service is active and has UDP listeners on `0.0.0.0:1812` and `0.0.0.0:1813`.
- Current deployed host client definitions contain only localhost IPv4 and IPv6 clients; no client for the WireGuard router subnet was found in the inspected `clients.conf`/`clients.d` files. Secrets were not displayed.
- Repository FreeRADIUS configuration defines a router client from `WG_NETWORK`; the app also generates a RouterOS `/radius` server at `WG_SERVER_IP`, with auth/accounting ports 1812/1813 and a shared secret sourced from app configuration.
- Current production app values make that address `10.7.0.1`, while the host’s `wg0` address is `10.60.0.1`. The current router/client network `10.7.0.0/16` also fails to describe the live WireGuard network.
- The app DB has no router record, so the Perl accounting module’s NAS-to-router mapping cannot be verified against a router row.

### Not verified

- The RADIUS shared secret was not read or compared.
- No MikroTik RADIUS authentication/accounting exchange was run.
- No active router exists to verify NAS-IP/NAS-Identifier mapping, accounting, or client source restrictions.
- The production host FreeRADIUS configuration and repository container configuration are not the same deployment: production runs a host service, while the repository’s Compose FreeRADIUS service is not running on that host.

## 6. Firewall and network evidence

| Layer | Evidence | Conclusion |
|---|---|---|
| WireGuard socket | Host listens on UDP 51820 | Local socket exists; not proof of internet reachability |
| UFW / host INPUT | UFW active; inbound entries include TCP 22, 80, 3000, 443 only; INPUT policy is DROP | No explicit UDP 51820, 1812, or 1813 allow rule was found; host policy is a blocker |
| DigitalOcean Cloud Firewall | `doctl` is unavailable and no Cloud Firewall inspection was performed | **Unverified** |
| External UDP reachability | No disruptive or unauthenticated probe was run | **Unverified** |
| Routing/forwarding | `net.ipv4.ip_forward=1`; app container route to `10.60.0.2` goes via its Docker gateway; Docker forwarding and bridge MASQUERADE rules exist | Local route plumbing exists; no peer means end-to-end route/return path remains unproven |
| Return path / handshake | No peers or positive handshakes | **Cannot verify** |

The host firewall must eventually allow WireGuard UDP from the intended public sources and RADIUS UDP only from the reconciled VPN subnet. The DigitalOcean Cloud Firewall must be checked separately. Do not expose RADIUS globally or add broad source ranges.

## 7. Confirmed working components

- The live `wg0` interface is UP with address `10.60.0.1/24` and listen port `51820`.
- `hotbandowifi.online` resolves to the inspected host address.
- MySQL server is `8.0.46`; the app can connect.
- The app peer directory bind mount points to the host directory, is writable by UID 1001, and has no descriptors.
- Docker forwarding and source NAT plumbing exists for the app bridge.
- Local fresh/upgrade database proofs passed after the in-scope migration correction.
- Code-level status logic checks a router-specific recent handshake rather than treating a heartbeat as VPN connectivity.

These facts do not establish a working production router connection.

## 8. Confirmed blockers and remaining unknowns

### Confirmed blockers

1. App WireGuard network/server address and public-key identity mismatch the live hub.
2. Production host watcher is absent; peer requests cannot reach `wg0` through the implemented file-watcher lifecycle.
3. Status JSON is absent, so the app cannot validate live host identity or report handshake status.
4. Production MySQL lacks `branches` and the five RADIUS views; its `mikrotiks` table has zero rows.
5. Production FreeRADIUS client list does not admit the WireGuard router subnet.
6. Host UFW has no explicit UDP rules for WireGuard or RADIUS under a DROP input policy.
7. Existing database volumes do not run newly mounted init scripts, and there is no automatic ordered runner for the full migration directory.
8. The watcher’s peer-preservation guard prevents unreviewed peer removal, but there is no explicit revocation workflow.

### Unknowns requiring operator/platform verification

- DigitalOcean Cloud Firewall rules and external UDP reachability.
- Running app container source revision: the image had no `org.opencontainers.image.revision` label, so deployment commit remains unknown.
- Production RADIUS secret parity, without exposing it.
- Actual MikroTik registration, RADIUS login/accounting, customer captive portal, and WireGuard handshake.
- Existing route overlap outside the inspected host route table and Docker subnets.

## 9. Required deployment sequence (not executed)

1. Capture backups: database dump and schema/object inventory; `/etc/wireguard/wg0.conf` and metadata; systemd unit inventory; watcher/status directories; current application environment through the secret manager. Do not copy secrets into logs or this report.
2. Reconfirm the exact live `wg0` address, public-key fingerprint, port, peers/AllowedIPs, routes, and firewall. Confirm no duplicates or overlap in the authoritative DB and descriptor directory.
3. Pin the application deployment commit and align only application/FreeRADIUS settings with the live WireGuard identity: `wg0`, `10.60.0.0/24`, `10.60.0.1`, UDP 51820, and the host’s actual public key. Keep server private key on the host. Reserve server/network/broadcast and any additional verified addresses before allocation.
4. On a database clone, apply the HQ migration, ordered application migrations, and canonical RADIUS views; verify backups, duplicate checks, `branches`, all views, and application queries. For production, use an approved existing-volume upgrade procedure; Compose init scripts alone will not upgrade it.
5. Reconcile host FreeRADIUS client restrictions to the same VPN subnet and verify secret parity without printing values. Configure host and DigitalOcean firewalls narrowly: WireGuard UDP 51820 for router ingress; RADIUS UDP 1812/1813 from the VPN subnet only. Confirm forwarding/NAT and return paths.
6. Back up watcher/systemd/status paths and run a read-only peer-preservation preflight. Review the installer’s activation/apply behavior before enabling anything. Install only with separate authorization; do not restart `wg-quick@wg0` or replace its private identity.
7. Verify the watcher’s fresh status JSON reports the exact live interface/address/network/port/key fingerprint and no apply error. Confirm the app accepts that status before approving a router.
8. Enroll one authorized test MikroTik. Verify a unique peer descriptor, host apply, server AllowedIPs, router key/IP, RADIUS auth, accounting, and a fresh key-specific handshake. Verify dashboard online/offline transition, then captive portal and paid/free entitlement on an isolated client.
9. Add a second router test, duplicate rejection, retry, suspension, and explicit revocation test. Do not test revocation by simply deleting a descriptor until an explicit safe revocation path exists.

## 10. Backup and rollback requirements

- Keep pre-change MySQL backups and restore-test them on a separate MySQL 8.0.46 instance. MySQL DDL is not generally transactional; do not promise a simple `ROLLBACK` for schema migrations. If needed, restore to a new volume/instance and switch only under an approved plan.
- Preserve the exact host `wg0.conf`, its permissions, and the live key fingerprint before watcher installation. The watcher has per-apply config backup/restore logic, but recovery must also account for live kernel state and must not run `wg-quick down/up`.
- Back up any existing status directory and units before install. Restore only the prior agent files/units; do not delete peers or replace host keys.
- Roll back app environment by restoring the prior secret-manager values. A configuration rollback to the currently mismatched values restores a known-broken state and must not be treated as service recovery.
- Firewall rollback must remove only the exact rules introduced for this migration and must preserve SSH/application access.
- No rollback or migration action was performed in this review.

## 11. Test record and local changes

Commands/evidence:

- Disposable exact MySQL image: `mysql:8.0.46`, `--network none`, tmpfs only.
- Fresh initialization: `01-schema.sql` → `02-hq-management.sql` → `03-radius-views.sql`; branches, five views, and location query passed.
- Upgrade: base schema + sentinel row; HQ migration twice; every `database/migrations/*.sql` in filename order twice; canonical RADIUS views twice; sentinel preserved; generated column/index and app location query passed.
- `npm test -- --runInBand tests/databaseSchemaInitialization.test.js tests/freeradiusNetworkConfig.test.js`: **2 suites passed, 7 tests passed**.
- `node --check database/migrate-radius.js`, `node --check tests/databaseSchemaInitialization.test.js`, and `git diff --check`: passed.
- `docker compose ... config --quiet` for both Compose variants: passed with temporary dummy interpolation values; the temporary `.env` file was removed.
- The full backend suite was not rerun; previous application-level fixes were outside this infrastructure task.

Local in-scope changes (uncommitted):

- `docker-compose.yml`, `docker-compose.prod.yml`: mount canonical RADIUS views as initialization step 03.
- `database/migrations/20261211_add_wireguard_ip_uniqueness.sql`: normalize MySQL 8 generated-expression metadata before comparison.
- `database/migrate-radius.js`: use canonical FreeRADIUS view source and avoid dropping existing views first.
- `database/radius-freeradius-config.sql`: now resolves to the canonical `freeradius/sql-views.sql` source.
- `tests/databaseSchemaInitialization.test.js`: initialization ordering, migration normalization, view-source and RADIUS-view regression assertions.
- This report.

The existing dirty application files and prior audit documents were not reset or overwritten. No commit or push was made.

## Final acceptance

**NO-GO.** Local database behavior is proven on MySQL 8.0.46 after the local changes. Production is not ready until the live network/key identity, watcher/status lifecycle, existing-volume schema upgrade, RADIUS client/secret path, host and Cloud Firewall, and end-to-end router handshake are reconciled and verified. Do not approve or provision a production router before these blockers are resolved.
