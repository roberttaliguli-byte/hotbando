# HotBando MikroTik A-Z Failure & Recovery Matrix

| # | Scenario | Expected Behavior | Observed Evidence / Test | Status |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `RB2011UiAS-2HnD` ROS 7.19 legacy wireless (`wlan1` only, no `wifi-qcom`) | No `/interface wifi set`, moves `wlan1` from `defconf` to `bridge-hotbando`, preserves `ether3` LAN | `routerProvisionScripts.test.js`, `routerParityMatrix.test.js`, `57,044` B package | VERIFIED (LOCAL/UNIT) |
| 2 | `defconf` Rule #5 `drop in-interface-list=!LAN` on guest bridge | Accepts DNS `53`, DHCP `67/68`, HotSpot `80/443/64872-64875`, ICMP on `bridge-hotbando`; blocks admin ports | `mikrotikEndToEndAccess.test.js` Section 1 | VERIFIED (LOCAL/UNIT) |
| 3 | Non-`ether1` / un-listed WAN (`sfp1`, `ether5`, `pppoe-out1`) | Falls back to active `0.0.0.0/0` `immediate-gw` interface; never wipes WAN | `mikrotikEndToEndAccess.test.js` Section 1 | VERIFIED (LOCAL/UNIT) |
| 4 | Router with no wireless interface | Warns & keeps `bridge-hotbando` ready for external AP | `routerParityMatrix.test.js` Case 5 | VERIFIED (LOCAL/UNIT) |
| 5 | Router with no active default route | Fails preflight before any mutation | `routerParityMatrix.test.js` Case 8 | VERIFIED (LOCAL/UNIT) |
| 6 | Duplicate/repeated script import or radio migration failure | Refuses duplicate/foreign resources; rolls back moved/added `wlan` ports before writing `# HOTBANDO-CONFIG-APPLIED-V1` | `routerProvisionScripts.test.js`, `routerParityMatrix.test.js` Case 10 | VERIFIED (LOCAL/UNIT) |
| 7 | Phone behind double-NAT (`10.5.50.x` -> `192.168.1.x` -> ISP NAT) | Verified only when `req.ip` matches authenticated router WAN IP AND `?ip=` resolves matching MAC on RouterOS | `mikrotikEndToEndAccess.test.js` Section 2 | VERIFIED (LOCAL/UNIT) |
| 8 | External spoofed `?mac=&ip=` attack | Rejected (`onWifi: false`, `identityStatus: 'unavailable'`) when `req.ip` does not match router WAN IP | `mikrotikEndToEndAccess.test.js` Section 2 | VERIFIED (LOCAL/UNIT) |
| 9 | Forged/early/concurrent ad completion | Rejected without `ad_start` or `< 80%` duration; concurrent requests serialized by `FOR UPDATE` + `recentViews` inside TX | `mikrotikEndToEndAccess.test.js` Section 3 | VERIFIED (LOCAL/UNIT) |
| 10 | Duplicate or invalid ClickPesa webhook | Invalid HMAC rejected `401`; processed duplicate returns `200 { duplicate: true }` without double credit | `mikrotikEndToEndAccess.test.js` Section 5 | VERIFIED (LOCAL/UNIT) |
| 11 | Time-expired, paid-quota-exhausted, or free-quota-exhausted active session | `expiryScheduler` calls `expireUserOnRouter()` (drops active + local `/ip/hotspot/user` + host) & resets DB cleanly even if router unreachable | `mikrotikEndToEndAccess.test.js` Section 4 | VERIFIED (LOCAL/UNIT) |
| 12 | Physical `RB2011` Stages 1-5 + live phone captive popup + real ClickPesa STK push | Must be executed interactively by operator on physical `D5AD0DD733CD` against production | Pending operator Stage 0-5 execution | UNTESTED ON HARDWARE |
