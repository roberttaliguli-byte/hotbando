# HotBando MikroTik Generator Audit (`utils/routerProvision.js`)

**Scope:** `generatePreparationScript`, `generateRegistrationScript`, `generateWaitScript`, `generatePollerRefreshScript`, `generateProvisionScript`, `createProvisioningPackage`, `generateConfirmationScript`  
**Model-specific scope (added 2026-12-18):** `utils/routerModels.js`, `utils/routerModelScripts.js`, and the isolated `utils/routerProvisionRb3011.js` generator. RB3011UiAS sessions use only the isolated scripts; the generic generators above remain unchanged for other boards.  
**Date:** 2026-12-12 (model-specific addition 2026-12-18)  

---

## 1. Defects Discovered & Repaired

| ID | Defect | Impact Before Fix | Fix Applied | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| **GEN-01** | `defconf` Rule #5 (`drop in-interface-list=!LAN`) blocked HotSpot client DHCP (`67,68`), HTTP/HTTPS/servlet (`80,443,64872-64875`), and ICMP on `bridge-hotbando` | Phones moving to `wlan1` / `bridge-hotbando` would fail HotSpot captive redirect & gateway access | Added `HotBando DHCP`, `HotBando HotSpot input`, and `HotBando ICMP` (`place-before=0` on `in-interface=$hotspotIface`), plus migration pre-/post-checks, without adding `bridge-hotbando` to `LAN` | `utils/routerProvision.js` (`wifiBridgeMigration` + section 3), verified by `tests/mikrotikEndToEndAccess.test.js` |
| **GEN-02** | `$wanIface` lookup only matched interfaces listed in `/interface list member where list="WAN"` | Non-`ether1` WAN uplinks (`sfp1`, `ether5`, `pppoe-out1`) without `WAN` list membership fell back to `ether1` | Added `immediate-gw` fallback parsing after `%` and validating via `/interface find where name=...` when `WAN` list match fails | `utils/routerProvision.js` (`:global wanIface` block), verified by `tests/mikrotikEndToEndAccess.test.js` |
| **GEN-03** | Provisioning `.rsc` package size exceeded 58,000-byte ROS 7.19 `/file get` safe limit (`59,525` bytes initially; `58,248` with API/admin passwords) | Server refused package creation (`HB_PROVISION_PACKAGE_TOO_LARGE`) | `createProvisioningPackage()` strips comment-only lines and leading indentation (preserving exact `\n` line counts), plus removed duplicate `HB_PROVISION_REMOVE` bloat and compacted `loginHtml` | Measured `57,044` bytes (`RB2011UiAS-2HnD`) and `57,877` bytes (`hAP ax2`) with API/HotSpot passwords and PSK set; `routerProvisionScripts.test.js` (51/51 passed) |

---

## 2. Verified Preserved Behaviors

- **Zero Destructive Reset:** Never emits `/system reset-configuration`.
- **RB2011 Legacy Wireless Safety:** `isRb2011LegacyWireless = /\bRB2011UiAS-2HnD\b/i.test(router.model)` suppresses `/interface wifi set ... configuration.ssid` so RouterOS 7.19 without `wifi-qcom` does not reject the `.rsc` file at parse time.
- **RB3011UiAS Wired-AP Isolation:** `utils/routerProvisionRb3011.js` emits no `/interface wireless` or `/interface wifi` command, keeps `ether1` as the untouched ISP WAN, reserves `ether2` as an isolated local admin/configuration management port (default DHCP network `192.168.99.0/24`), and moves `ether3`–`ether10` plus `sfp1` to `bridge-hotbando` so external APs can be connected to any of those ports. Model mismatch is rejected server-side before a one-time credential is consumed.
- **Radio Migration & Rollback:** `wifiBridgeMigration` validates DHCP, DNS redirects (`dynamic=no and invalid=no`), RADIUS client (`1812/1813`), active default route, and `HotBando DHCP`/`HotSpot input` BEFORE moving `wlan1`, and rolls back moved/added bridge ports on post-check failure.
- **No Unconfigured Secret Fallbacks:** `hotbando-api` and `admin` HotSpot users are omitted unless `MIKROTIK_API_PASSWORD` / `HOTSPOT_ADMIN_PASSWORD` are configured in `.env`.
- **RADIUS Incoming Preservation:** Does not modify operator `/radius incoming` port settings (`1700`/`3799`); uses outbound Access-Request (`1812`) & Accounting-Request (`1813`) over WireGuard (`10.60.0.1`).
