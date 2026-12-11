# HotBando End-to-End Provisioning Flow (A-Z)

**Architecture:** `MikroTik RB2011 -> HTTPS Zero-Touch -> MySQL + Host WireGuard Watcher (hotbando-wg-apply) -> RouterOS Import -> WireGuard Handshake -> FreeRADIUS -> HotSpot Portal`

---

## 1. Ordered Zero-Touch & Operator Provisioning Flow

1. **Stage 0 (Read-Only Backup & Discovery):**
   - Run `/export hide-sensitive file=hb-backup-before-hotbando` and verify `/certificate print`, `/ip service print`, `/system ntp client print`, and HTTPS connectivity to `https://hotbandowifi.online/health`.
2. **Stage 1 (Preparation — `generatePreparationScript`):**
   - Enables RouterOS built-in CA anchors (`/certificate settings set builtin-trust-anchors=trusted`), sets `Africa/Dar_es_Salaam`, adds Cloudflare/Google NTP servers idempotently, waits up to 180s for `status="synchronized"`, and posts serial/identity/model/RouterOS version to `POST /api/zero-touch/prepare`.
   - Must print `# HOTBANDO-PREPARATION-VERIFIED-V1`.
3. **Stage 2 (Registration — `generateRegistrationScript`):**
   - Verifies physical serial matches owner-selected session serial and calls `POST /api/zero-touch/register`.
   - Server reserves WireGuard tunnel IP (`10.60.0.x`), stores router keys, sets `setup_status='pending'`, and returns `# HOTBANDO-REGISTRATION-VERIFIED-V1` + pending wait poller (`generateWaitScript`: `hotbando-poll` + `hotbando-heartbeat`, interval `2m`, TLS verified `check-certificate=yes`).
4. **Stage 3 (Admin Approval + Host Peer Application):**
   - Admin approves router in Admin Panel (`routes/routerProvisioningAdmin.js` -> `routes/mikrotikSetup.js`).
   - Router status moves `pending -> configuring`, credentials issue/bind, and on next `POST /api/zero-touch/provision` request, backend publishes peer descriptor `<ip>.peer` (`0600`) to `/host-wireguard-peers` (`hotbando-wg-apply` applies peer to `wg0` and writes `status.json`).
   - Delivery fails closed (`HB-WG-HOST-PROVISIONING-FAILED`) unless host confirms peer application.
5. **Stage 4 (Router Configuration Import — `generateProvisionScript`):**
   - `hotbando-poll` receives `# HOTBANDO-PROVISION-V1` package (`< 58,000` bytes), imports sections:
     1.Preflight conflicts & ROS 7 gate
     2.WAN route + `wanIface` detection + `bridge-hotbando` creation
     3.WireGuard `wg-hotbando` (`10.60.0.x/32`, endpoint `hotbandowifi.online:51820`, keepalive `25s`, peer IP `10.60.0.1/32`) & API subnet allow-list
     4.Gateway `10.5.50.1/24`, DHCP server/pool, static captive DNS intercepts, NAT masquerade & DNS redirects, `chain=input` firewall exceptions (`53`, `67/68`, `80/443/64872-64875`, `icmp`)
     5.HotSpot server/profile (`login-by=http-pap,http-chap,mac`, RADIUS `1812/1813` src `10.60.0.x`), walled garden, `hotbando-watchdog`, `hotspot/login.html` redirect, and `hotbando-config-revision.txt`
     6.Guarded `wlan1` migration (`defconf -> bridge-hotbando`) with automatic rollback on post-check failure
     7.Heartbeat `setup_complete=1&config_revision=<rev>` and `/file add name="hotbando-config-applied.txt" contents="# HOTBANDO-CONFIG-APPLIED-V1"`
6. **Stage 5 (Backend Verification & Confirmation):**
   - Backend promotes `setup_status='configured'` & `status='online'` **only** after verifying `config_revision` and a fresh (`<= 180s`) WireGuard handshake in `status.json`.
   - Next `hotbando-poll` check on `POST /api/zero-touch/provision/status` receives `# HOTBANDO-CONFIGURED-V1`, stops `hotbando-poll`, and removes `hotbando-config-applied.txt`.
