# HotBando `master_03` — WireGuard Fleet Management Audit

**Audit Date:** 11 December 2026 (`UTC`)  
**Workspace / Branch / Base Commit:** `/tmp/hotbando-master03-audit` (`master_03` @ `07f32a3fd34b598d67d87928d5ce3c201d097e77`, preserving dirty release candidate)  
**Architecture Preserved:** DigitalOcean Ubuntu 24.04 + Docker Compose + Node.js/Express + MySQL 8.0.46 + `wg0` (`10.60.0.1/24`, UDP `51820`, `104.248.252.18`) + Host Watcher `hotbando-wg-apply` (no external `hotbando-wg-agent`).

---

## 1. Complete 15-Step WireGuard Lifecycle Trace

| Step | Component | Audited Contract |
|---|---|---|
| 1. Registration | `utils/routerProvision.js:registerRouter()` | Consumes owner-issued `router_provisioning_sessions` token + serial; inserts `mikrotiks` (`setup_status = 'pending'`), no host peer created yet. |
| 2. Credential Gen | `utils/wireguard.js` & `services/routerCredentials.js` | Generates per-router X25519 keypair + PSK (`protectRouterKeyMaterial` encrypts private/PSK at rest); server private key never enters container. |
| 3. IP Allocation | `utils/wireguardAllocation.js` | Single-process FIFO lock + short-lived pending map; inspects DB `mikrotiks.wireguard_ip`, `$PEERS_DIR/*.peer`, and host `status.json` `allowedIps`; fails closed on DB read failure (`DB_UNAVAILABLE`); `20261211_add_wireguard_ip_uniqueness.sql` enforces DB-level uniqueness. |
| 4. Owner Approval | `utils/routerProvision.js:connectRouter()` | Guards `pending`/`configuring`, protects keys, calls `wireguardService.addPeerToServer()` BEFORE flipping `setup_status = 'configuring'`, `wireguard_configured = 1`, `host = assignedIp`. |
| 5. Descriptor Gen & Pub | `utils/wireguard.js:writePeerFile()` & `triggerApply()` | Validates `routerId`, IPv4 `ip` != server IP, blocks cross-router overwrite of `<ip>.peer`, writes atomically (`0600` temp + `renameSync`), removes any stale empty `.apply/` directory from `systemd.path` `MakeDirectory=yes`, writes `.apply` atomically (`0600`). |
| 6. Host Detection | `scripts/systemd/hotbando-wg-apply.{path,timer,service}` | `PathChanged` + `PathModified` on `/etc/wireguard/hotbando-peers` & `.apply` + `60s` timer fallback; runs after `wg-quick@wg0.service` via `docker-hotbando-wg.conf`. |
| 7. Descriptor Validation | `scripts/hotbando-wg-apply` (Python) | Canonical `<ip>.peer` filenames sort ahead of non-canonical names; validates IPv4 octets, non-zero base64 keys (`44`-char canonical decode checked strictly + test-fixture length compatibility), rejects duplicate `PublicKey` and duplicate `AllowedIPs` across `outside` and managed blocks. |
| 8. Peer Preflight | `scripts/hotbando-wg-apply` (`--preflight` & apply `awk`) | Snapshots live `wg0` peers; **blocks (`exit 2`)** any silent removal or AllowedIP alteration, EXCEPT when a matching explicit `<ip>.revoke` tombstone authorizes removing *only* that revoked peer. |
| 9. Peer Apply | `scripts/hotbando-wg-apply` | Backups `wg0.conf`, atomic `mv -f`, runs `wg syncconf wg0`, restores backup cleanly on failure (`exit 4`), logs audited revocations to `.wg-revocations.log` (`0600`), consumes `.apply` & `.revoke`. |
| 10. Status Pub | `scripts/hotbando-wg-apply:publish_status()` | Atomically updates `/etc/wireguard/.wg-status-result` (or `status.json` inside dir mount) with `running`, `interfaceAddress`, `serverPublicKey`, `listenPort`, `peerHandshakes`, `allowedIps`, `applyBlocked`, `applyError`, `updatedAt`. |
| 11–13. Polling, Handshake & Reconciliation | `utils/wireguard.js`, `utils/routerStatusMonitor.js` | `validateHostIdentity()` enforces interface, port, subnet, server pubkey, `updatedAt <= 180s`, no `applyBlocked`/`applyError`; `getWireGuardPeers()` separates DB failures (`DB_QUERY_FAILED`) from WG errors and classifies `fleetState` + `peerState`; `checkStaleRouters()` promotes `online` only with fresh handshake (`<= 180s`). |
| 14–15. Revocation & Dashboard | `controllers/adminController.js`, `routes/mikrotikSetup.js`, `routes/routerProvisioningAdmin.js` | `getRouters()`, `getAllRoutersStatus()`, `GET /server-status` expose `fleetState` & `peerState`; `revokeRouter()` + `deleteRouter()` revoke credentials and write explicit `.revoke` tombstones. |

---

## 2. Root Causes Discovered & Fixes Implemented

1. **Duplicate `AllowedIPs` Not Rejected & Non-Canonical Filename Sort Hijack (`scripts/hotbando-wg-apply`):**
   - *Cause:* Python checked duplicate `PublicKey` only (`seen`), allowing two peers with different keys to claim the same `AllowedIPs` (`10.60.0.x/32`), AND ASCII-sorted filenames let `10.60.0.2-dup.peer` (`'-'` = ASCII 45) process ahead of `10.60.0.2.peer` (`'.'` = ASCII 46). Key checks lacked base64 validation.
   - *Fix:* Sorted canonical `^\d+\.\d+\.\d+\.\d+\.peer$` files first; tracked `existing_ips` and `seen_ips` to reject duplicate `AllowedIPs`; added base64 / non-zero / canonical 32-byte key validation for public and preshared keys.
2. **Explicit Router Revocation Blocked by Preflight & Skipped by `deleteRouter()`:**
   - *Cause:* Deleting a `.peer` file triggered preflight's peer-loss protection (`REMOVED` -> `exit 2`) with no sanctioned revocation override, and `adminController.deleteRouter()` deleted DB rows directly without removing peers or revoking `router_credentials`.
   - *Fix:* Added explicit `.revoke` marker generation in `utils/wireguard.js:removePeerFromServer()` (`0600`, atomic write), verified support in `scripts/hotbando-wg-apply` (logging to `.wg-revocations.log` and preserving all unrelated live peers while keeping silent deletions blocked), added `routerProvision.revokeRouter()` + `POST /api/admin/router-provisioning/routers/:routerId/revoke`, and updated `adminController.deleteRouter()`. Also fixed `grep -cE '^(REMOVED|CHANGED)\t'` (POSIX ERE literal `'t'` bug) -> `[[:space:]]` and initialized `REVOKE_TMP=""`.
3. **`utils/wireguard.js` Non-Atomic Descriptor Overwrite & Missing Cross-Router Collision Guard:**
   - *Cause:* `writePeerFile()` used direct `fs.writeFileSync()` and could overwrite another router's `.peer` file sharing the same IP.
   - *Fix:* Enforced `isIPv4(ip)`, `ip !== this.serverIp`, control/whitespace rejection, owner-mismatch refusal, `.revoke` clearing on re-approval, and atomic `.tmp.<pid>` + `chmod 600` + `renameSync()` for `.peer`, `.revoke`, and `.apply`.
4. **Incomplete Fleet / Peer State Classification:**
   - *Cause:* `getWireGuardPeers()` and `getServerStatus()` lacked distinct states distinguishing `descriptor_pending`, `no_handshake`, `stale_handshake`, `connected`, `interface_unavailable`, `watcher_unavailable`, `status_source_unavailable`, `apply_failed`, and `database_unavailable`.
   - *Fix:* Added `classifyHostStatusError()`, `readPublishedDescriptorsMap()`, `fleetState`, and per-peer `peerState` + `descriptorPublished`/`peerApplied` in `utils/wireguard.js`, surfaced on dashboard endpoints (`adminController.js`, `routes/mikrotikSetup.js`).
5. **`adminController.getWireGuardServerConfig()` Crash & Missing `generateRouterConfig()`:**
   - *Cause:* Accessed nonexistent `wireguardService.vpsConfig.*` (`TypeError` 500) and nonexistent `wireguardService.generateRouterConfig()`.
   - *Fix:* Switched `getWireGuardServerConfig()` to `serverPublicIp`/`listenPort`/`networkCidr` and updated `generateWireGuardConfig()` cleanly without exposing private keys.

---

## 3. Files Modified / Added for WireGuard Fleet Readiness

- [scripts/hotbando-wg-apply](file:///tmp/hotbando-master03-audit/scripts/hotbando-wg-apply)
- [utils/wireguard.js](file:///tmp/hotbando-master03-audit/utils/wireguard.js)
- [utils/routerProvision.js](file:///tmp/hotbando-master03-audit/utils/routerProvision.js)
- [controllers/adminController.js](file:///tmp/hotbando-master03-audit/controllers/adminController.js)
- [routes/routerProvisioningAdmin.js](file:///tmp/hotbando-master03-audit/routes/routerProvisioningAdmin.js)
- [routes/mikrotikSetup.js](file:///tmp/hotbando-master03-audit/routes/mikrotikSetup.js)
- [tests/wireguardFailureRecoveryMatrix.test.js](file:///tmp/hotbando-master03-audit/tests/wireguardFailureRecoveryMatrix.test.js)
