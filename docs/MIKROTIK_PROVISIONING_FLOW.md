# HotBando End-to-End Provisioning Flow (A-Z)

**Architecture:** `MikroTik RB2011 -> HTTPS Zero-Touch -> MySQL + Host WireGuard Watcher (hotbando-wg-apply) -> RouterOS Import -> WireGuard Handshake -> FreeRADIUS -> HotSpot Portal`

---

## 1. Ordered Zero-Touch & Operator Provisioning Flow

1. **Stage 0 (Model selection + read-only backup):**
   - In the admin enrollment modal, select the exact MikroTik model **before** entering the serial. The server validates the selection and stores it on the enrollment session (`target_model`); no script is generated until this is done.
   - Run `/export hide-sensitive file=hb-backup-before-hotbando` and verify `/certificate print`, `/ip service print`, `/system ntp client print`, and HTTPS connectivity to `https://hotbandowifi.online/health`.
   - For `RB3011UiAS`, upgrade RouterOS to **7.19+ first** — the built-in trust store used for certificate-verified enrollment is unavailable on 7.18.x.
2. **Stage 1 (Preparation — model-bound script):**
   - The selected model determines the generator. `RB3011UiAS` uses its isolated `generateRb3011PreparationScript` (board-name + RouterOS 7.19+ guard before any HTTPS request); other/legacy boards keep `generatePreparationScript`.
   - Enables RouterOS built-in CA trust (`builtin-trust-anchors=trusted` on 7.19/7.20, with a `builtin-trust-store=all` fallback for 7.21+), sets `Africa/Dar_es_Salaam`, adds Cloudflare/Google NTP servers idempotently, waits up to 180s for `status="synchronized"`, and posts serial/identity/model/RouterOS version to `POST /api/zero-touch/prepare`.
   - The server rejects preparation when the reported `board-name` differs from the session's selected model.
   - Download the `.rsc` and run `/import file-name=hotbando-step-1-preparation.rsc` in WebFig; do not paste it line by line into a terminal.
   - Must print `# HOTBANDO-PREPARATION-VERIFIED-V1`.
3. **Stage 2 (Registration — model-bound script):**
   - Verifies physical serial matches owner-selected session serial and calls `POST /api/zero-touch/register`. The server also requires the router's reported `model` to match the session's selected model before consuming the one-time credential.
   - Server reserves WireGuard tunnel IP (`10.60.0.x`), stores router keys, sets `setup_status='pending'`, and returns `# HOTBANDO-REGISTRATION-VERIFIED-V1` + pending wait poller (`generateWaitScript`: `hotbando-poll` + `hotbando-heartbeat`, interval `2m`, TLS verified `check-certificate=yes`).
4. **Stage 3 (Admin Approval + Host Peer Application):**
   - Admin approves router in Admin Panel (`routes/routerProvisioningAdmin.js` -> `routes/mikrotikSetup.js`).
   - Router status moves `pending -> configuring`, credentials issue/bind, and on next `POST /api/zero-touch/provision` request, backend publishes peer descriptor `<ip>.peer` (`0600`) to `/host-wireguard-peers` (`hotbando-wg-apply` applies peer to `wg0` and writes `status.json`).
   - Delivery fails closed (`HB-WG-HOST-PROVISIONING-FAILED`) unless host confirms peer application.
5. **Stage 4 (Router Configuration Import — model-bound `generateProvisionScript`):**
   - `hotbando-poll` receives `# HOTBANDO-PROVISION-V1` package (`< 58,000` bytes). A session bound to `RB3011UiAS` is served only by `generateRb3011ProvisionScript`; the generic generator is untouched for other boards.
   - For `RB3011UiAS`: `ether1` remains the DHCP WAN from the ISP, `ether2` is an isolated local admin/configuration management port (default `192.168.99.1/24` with DHCP), `ether3`–`ether10` and `sfp1` become wired AP/client ports on `bridge-hotbando`, and no `/interface wireless` or `/interface wifi` command is emitted. External APs must use `ether3`–`ether10` or `sfp1`; never `ether1` or `ether2`.
   - Imported sections:
     1.Preflight conflicts & ROS 7 gate
     2.WAN route + `wanIface` detection + `bridge-hotbando` creation
     3.WireGuard `wg-hotbando` (`10.60.0.x/32`, endpoint `hotbandowifi.online:51820`, keepalive `25s`, peer IP `10.60.0.1/32`) & API subnet allow-list
     4.Gateway `10.5.50.1/24`, DHCP server/pool, static captive DNS intercepts, NAT masquerade & DNS redirects, `chain=input` firewall exceptions (`53`, `67/68`, `80/443/64872-64875`, `icmp`)
     5.HotSpot server/profile (`login-by=http-pap,http-chap,mac`, RADIUS `1812/1813` src `10.60.0.x`), walled garden, `hotbando-watchdog`, `hotspot/login.html` redirect, and `hotbando-config-revision.txt`
     6.Guarded `wlan1` migration (`defconf -> bridge-hotbando`) with automatic rollback on post-check failure (generic radio models only; skipped by RB3011UiAS)
     7.Heartbeat `setup_complete=1&config_revision=<rev>` and `/file add name="hotbando-config-applied.txt" contents="# HOTBANDO-CONFIG-APPLIED-V1"`
6. **Stage 5 (Backend Verification & Confirmation):**
   - Backend promotes `setup_status='configured'` & `status='online'` **only** after verifying `config_revision` and a fresh (`<= 180s`) WireGuard handshake in `status.json`.
   - Next `hotbando-poll` check on `POST /api/zero-touch/provision/status` receives `# HOTBANDO-CONFIGURED-V1`, stops `hotbando-poll`, and removes `hotbando-config-applied.txt`.
