# HotBando MikroTik Confirmation Protocol Audit

**Scope:** `routes/zeroTouch.js`, `utils/routerProvision.js` (`generateWaitScript`, `generateConfirmationScript`), `utils/routerLifecycle.js`  
**Date:** 2026-12-12  

---

## 1. Marker Contract & State Machine Verification

| Marker | Issued By | Router / Backend Action | Verification Prerequisite |
| :--- | :--- | :--- | :--- |
| `# HOTBANDO-PREPARATION-VERIFIED-V1` | Backend (`/prepare`) | Confirms NTP clock & trusted CA anchors prior to enrollment | Serial non-empty, ROS 7, HTTPS valid |
| `# HOTBANDO-REGISTRATION-VERIFIED-V1` | Backend (`/register`) | Installs pending poller (`hotbando-poll` + `hotbando-heartbeat`) | Single-use registration secret valid & serial matches |
| `# HOTBANDO-PENDING-V1` | Backend (`/provision/status`, `/provision`) | Router stays idle; never clears `hotbando-config-applied.txt` | `setup_status='pending'` |
| `# HOTBANDO-PROVISION-READY-V1` | Backend (`/provision/status`) | Signals router to fetch full package once (`!hbConfigAlreadyApplied`) | `setup_status='configuring'` |
| `# HOTBANDO-PROVISION-V1` | Backend (`/provision`) | Full RouterOS `.rsc` imported by `/import` | Host `hotbando-wg-apply` confirmed peer applied |
| `# HOTBANDO-CONFIG-APPLIED-V1` | Router (`hotbando-config-applied.txt`) | Written **only** after migration & post-checks pass; blocks blind re-imports | All pre- & post-migration checks pass (`hbBridgeMigrationErrors == 0`) |
| `# HOTBANDO-CONFIGURED-V1` | Backend (`/provision/status`) | Stops `hotbando-poll` scheduler and clears applied marker file | `setup_status='configured'` promoted ONLY after `config_revision` match + fresh `<=180s` WG handshake |
| `# HOTBANDO-ERROR-V1` | Backend | Logs `error_id`, `request_id`, `host_error_id`, `host_request_id` without secret leak | Auth/host/revision/validation failure |

---

## 2. `generateConfirmationScript()` Verification

`utils/routerProvision.js` (`lines 1840-1885`) generates the standalone RouterOS confirmation script verifying:
1. `hotbando-config-revision.txt` exists and equals exact `expectedRevision`.
2. `hotbando-pool`, enabled `hotbando-dhcp`, enabled `hotbando-server`, and `HotBando FreeRADIUS` (`10.60.0.1:1812/1813`) exist uniquely.
3. `wg-hotbando` interface, peer (`serverPublicKey`), and tunnel address (`assignedIp/32`) exist uniquely, logging `last-handshake`.
4. Halts with `:error` if any mandatory check fails (`hbConfirmErrors > 0`).
5. Writes `# HOTBANDO-CONFIG-APPLIED-V1` and retries `POST /api/zero-touch/provision/status` up to 3 times over certificate-verified HTTPS (`check-certificate=yes`) with `router_id`, URL-encoded `pollToken`, and `config_revision`.

**Result:** Confirmation protocol parity with `pure_hotbando` holds and prevents false-online states caused by script download or unverified heartbeats.
