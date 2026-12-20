# HotBando MikroTik Device Discovery Analysis

**Target Device:** Operator-connected MikroTik `RB2011UiAS-2HnD` (`revision: r3`)  
**Discovery Source:** Read-only terminal output pasted by operator (`RouterOS 7.19 (stable)`)  
**Date:** 2026-12-12  

---

## 1. Observed Hardware & Software Profile

| Field | Observed Value | Provisioning Impact |
| :--- | :--- | :--- |
| Identity | `MikroTik` | Will be set to DB `router_name` (or `routerID`). |
| Model / Board | `RB2011UiAS-2HnD` (`ar9344`, `mipsbe`) | Triggers `isRb2011LegacyWireless = true` in `utils/routerProvision.js`. |
| Serial Number | `D5AD0DD733CD` | Hardware binding identifier for Zero-Touch enrollment & registration. |
| RouterOS Version | `7.19 (stable)` (`build-time: 2025-05-22 07:53:44`) | Supports WireGuard (`/interface wireguard`) and `/certificate settings set builtin-trust-anchors=trusted`. |
| Firmware | `current-firmware: 6.48` / `upgrade-firmware: 7.19` | Compatible with ROS 7.19 provisioning; optional upgrade deferred to operator maintenance window. |
| Packages | `routeros 7.19`, `wireless 7.19`, `user-manager 7.19` | Uses legacy `/interface wireless` (`wlan1`, Atheros AR9300). `/interface wifi` (`wifi-qcom`) is absent. |
| Memory / HDD | `76.9 MiB` free / `128.0 MiB`; `106.0 MiB` free / `128.0 MiB` | Sufficient for 57 KB provisioning `.rsc` under ROS 7.19 60 KiB `/file get` limit (`57,044` bytes measured with all credentials). |
| Clock & Timezone | `2026-12-11 23:55:38`, `Africa/Dar_es_Salaam (+03:00)`, `time-zone-autodetect: yes` | Clock currently accurate; Step 1 preparation enables `ntp` sync explicitly. |

---

## 2. Interfaces, WAN Routing & Operator Management Protection

- **WAN (`ether1`):** Active (`R`), in `interface list WAN`, DHCP client `defconf` bound at `192.168.1.153/24`, gateway `192.168.1.1`, active default route `DAd 0.0.0.0/0 gateway=192.168.1.1 immediate-gw=192.168.1.1%ether1 vrf-interface=ether1`.
- **Operator Management Port (`ether3`):** Active slave (`RS`) on `bridge` (`comment=defconf`, `192.168.88.1/24`, DHCP pool `192.168.88.10-192.168.88.254`). **CRITICAL:** `ether2..ether10` and `sfp1` MUST stay on `bridge` so operator management over `ether3` is never disrupted.
- **HotSpot Target Radio (`wlan1`):** Running slave (`RS`) on `bridge` with `comment=defconf`, MAC `08:55:31:F0:34:47`, `ssid="MikroTik-F03447"`. Preflight explicitly allows migrating `wlan1` from `bridge` (`defconf`) to `bridge-hotbando` (`HotBando wireless port`) only after DHCP, HotSpot, NAT, DNS redirect, firewall input rules, and RADIUS checks succeed.
- **RB3011UiAS enrollment override:** The selected `RB3011UiAS` has no `wlan1` and no built-in radio. Its controlled configuration reserves `ether2` as a dedicated local admin/configuration management port (default `192.168.99.1/24` with DHCP, isolated from guests) and moves `ether3`–`ether10` plus `sfp1` to `bridge-hotbando` for external APs; remote management remains via the WireGuard tunnel. The `ether3` operator-management note above applies to the earlier radio-equipped discovery device only.

---

## 3. Critical `defconf` Firewall & NAT Interactions Found

1. **`defconf` Rule #5 (`chain=input action=drop in-interface-list=!LAN`):**
   - `bridge` is in `list=LAN`, `ether1` is in `list=WAN`, and `bridge-hotbando` is **not** in `LAN`.
   - Prior `master_03` only allowed `udp/53` and `tcp/53` on `bridge-hotbando`, leaving client DHCP renewals (`udp/67,68`), HotSpot HTTP/HTTPS/proxy portal redirects (`tcp/80,443,64872-64875`), and `icmp` blocked by Rule #5.
   - **Resolved in `master_03`:** `utils/routerProvision.js` now adds `place-before=0` `chain=input` rules on `$hotspotIface` for `HotBando DHCP` (`udp 67,68`), `HotBando HotSpot input` (`tcp 80,443,64872-64875`), and `HotBando ICMP` (`icmp`), while keeping `bridge-hotbando` **out** of `LAN` so guest Wi-Fi clients remain blocked from router Winbox/SSH/API management ports.
2. **Double-NAT Captive Portal Client IP Reality:**
   - Phones on `10.5.50.0/24` leave via `ether1` (`192.168.1.153` -> upstream `192.168.1.1` -> ISP NAT) when contacting `https://hotbandowifi.online`.
   - Fixed `routes/hotspotApi.js` + `utils/portalRouterIdentity.js` + `routes/zeroTouch.js` so NAT-ted `?router_id=...&mac=$(mac)&ip=$(ip)` sessions verify both the router's authenticated public WAN IP and the router-observed LAN MAC/IP lease.

---

## 4. Minimal Pre-Provisioning Operator Checks Still Recommended

No destructive action or reset is needed (`defconf` is clean and no conflicting `bridge-hotbando`, `/radius`, `/ip hotspot`, or `/interface wireguard` objects exist). Before Stage 1, verify read-only certificate trust and HTTPS reachability to `hotbandowifi.online`:
- `/certificate print`
- `/ip service print`
- `/system ntp client print`
- `/tool fetch url="https://hotbandowifi.online/health" mode=https check-certificate=yes keep-result=no`
