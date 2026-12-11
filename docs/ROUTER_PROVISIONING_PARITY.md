# HotBando `master_03` — Router Provisioning Parity Specification

## 1. End-to-End Owner-Issued V3 Enrollment Flow

1. **Session Creation (Owner UI -> Backend):**  
   `POST /api/admin/router-provisioning/sessions` creates an expiring `router_provisioning_sessions` record tied to `owner_user_id` and `target_serial_normalized` (`uq_rps_one_issued_per_serial` generated column prevents duplicate active issued sessions per serial) and returns single-use secrets/scripts (`preparation-script`, `registration-script`, `verification`, `pending-script`).
2. **Router Preparation (`POST /api/zero-touch/prepare`):**  
   Fresh router posts hardware identity (`serial_number`, `identity`, `model`, `firmware_version`, `routeros_version`) with its one-time preparation token. Backend records `preparation_verified_at` and metadata.
3. **Router Registration (`POST /api/zero-touch/register`):**  
   Router authenticates with owner-issued one-time enrollment secret, matching `serial_number`. Backend executes `registerRouter()`:
   - Allocates unique `10.60.0.x` WireGuard IP from `10.60.0.0/24` (via `wireguardAllocation`).
   - Generates router WireGuard keypair and preshared key (encrypted at rest before storage), creates split `router_credentials` (`heartbeat`, `poll`, `management`, `config_mac_key`), and creates `mikrotiks` row with `setup_status = 'pending'`.
   - Returns a minimal polling script without creating any `wg0` host peer before owner authorization.
4. **Owner Approval (`POST /api/mikrotik-setup/routers/:id/connect` / `routerProvision.connectRouter()`):**  
   Publishes `.peer` descriptor into `/host-wireguard-peers`, triggers `.apply`, waits for host watcher confirmation (`waitForPeerApplied`), sets `setup_status = 'configuring'`, `wireguard_configured = 1`, `host = assignedIp`, and computes `config_revision` on package generation.
5. **Provisioning Poll & Script Delivery:**
   - `POST /api/zero-touch/provision/status` returns explicit state marker:
     - `# HOTBANDO-PENDING-V1` (not yet approved)
     - `# HOTBANDO-PROVISION-READY-V1` (approved & ready to fetch configuration)
     - `# HOTBANDO-CONFIGURED-V1` (already configured and backend-verified)
   - `POST /api/zero-touch/provision` delivers `# HOTBANDO-PENDING-V1`, `# HOTBANDO-CONFIGURED-V1`, a staged poller-refresh package (`generatePollerRefreshScript()`), or the signed configuration package (`X-HotBando-Package-ID`, `X-HotBando-Payload-SHA256`, `X-HotBando-Source-Commit`).
6. **Staged Credential Rotation:**  
   `POST /api/admin/router-provisioning/routers/:routerId/rotate` stages `pending_*` tokens in `router_credentials`; router verifies (`POST /api/zero-touch/poller-refresh/verify` -> `# HOTBANDO-REFRESH-VERIFIED-V1`) and activates (`POST /api/zero-touch/poller-refresh/activate` -> `# HOTBANDO-REFRESH-ACTIVATED-V1`).
7. **Confirmation & Connectivity Verification (`POST /api/zero-touch/heartbeat`):**  
   After applying config, router logs `# HOTBANDO-CONFIG-APPLIED-V1` locally, runs validation checks (`generateConfirmationScript()` or embedded checks), and posts `setup_complete=1` with `config_revision`.  
   Backend only promotes `setup_status = 'configured'` and `status = 'online'` when:
   - `router.wireguard_ip` and `router.wireguard_public_key` exist,
   - `reportedRevision === router.config_revision` (when `config_revision` is set),
   - Host `status.json` confirms `wg0` is running (`identityVerified !== false`) AND the router peer's latest WireGuard handshake age is `<= 180` seconds.

---

## 2. State Machine & `verificationState` Values

| Router / Backend Condition | `verificationState` Returned by `/heartbeat` | `setupVerified` |
|---|---|---|
| `setup_status = 'pending'` | `waiting_for_provisioning` | `false` |
| `setup_status = 'configuring'`, `setup_complete != '1'` | `configuration_download_pending` | `false` |
| `setup_complete = '1'`, missing `wireguard_ip` or `wireguard_public_key` | `missing_tunnel_identity` | `false` |
| `setup_complete = '1'`, revision mismatch | `config_revision_mismatch` | `false` |
| `setup_complete = '1'`, host `status.json` unavailable / unverified | `wireguard_management_unavailable` | `false` |
| `setup_complete = '1'`, no fresh WG handshake (`> 180s` or `0`) | `applied_without_handshake` | `false` |
| `setup_complete = '1'`, fresh WG handshake + DB promotion succeeded | `configured_and_verified` | `true` |

Note: `/provision/status` returns `# HOTBANDO-CONFIGURED-V1` only when `setup_status === 'configured'`. Applying a script on a router alone sets `# HOTBANDO-CONFIG-APPLIED-V1` locally; `# HOTBANDO-CONFIGURED-V1` is issued exclusively after backend verification.

---

## 3. RouterOS 7.19 Configuration Generator Guarantees

- **Balanced Syntax & Quoted `where` Predicates:** Verified brace/quote delimiter parser across all generated scripts (`routerOsDelimiterError(script) === null`).
- **Pre-Mutation Active Default Route Guard:** Inspects active IPv4 default routes (`dst-address=0.0.0.0/0 active=yes`); aborts before any router mutation if missing.
- **Dynamic WAN Interface Preservation:** Resolves existing interface list `list="WAN"` (`$wanIface`) cleanly across `ether1`, `sfp1`, or custom WAN ports without breaking DHCP client or operator WAN ports.
- **Safe Radio Migration & Zero-Radio Wired Support:** Moves legacy `/interface wireless` (`wlan*`) or RouterOS 7 Wave2 `/interface wifi` (`wifi*`) into `bridge-hotbando`; when no wireless interface exists (`$wirelessCount = 0`), logs `HotBando post-migration check: no wireless radio present; bridge-hotbando ready for external AP` cleanly without incrementing failure counters.
- **Idempotency & Non-Destructive Preservation:** Uses find-or-update guards across bridges, IP pools, DHCP servers, HotSpot profiles, firewall filter/NAT (`hb-*` comments), RADIUS, WireGuard (`wg-hotbando`), and schedulers. Never emits `/system reset-configuration`.
- **Production FreeRADIUS & WireGuard Settings:**
  - WireGuard hub: `endpoint-address=hotbandowifi.online`, `endpoint-port=51820`, `allowed-address=10.60.0.1/32`, server public key from env (`PGVEZwNxuuFNBMXwxwGgZCbkGe0s0g2Yy9DFY6K6NDU=` in prod), router tunnel `assignedIp/32`. Never embeds WG server private key or other routers' secrets.
  - RADIUS: `service=hotspot address=10.60.0.1 authentication-port=1812 accounting-port=1813`. No `/radius incoming` port `1700` statements.
- **Certificate-Verified HTTPS:** Poller and heartbeat use `mode=https check-certificate=yes` against `https://hotbandowifi.online` (or configured `PUBLIC_BASE_URL`).
