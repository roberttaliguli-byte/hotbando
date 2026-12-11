# HotBando MikroTik A-Z Test & Validation Report

**Repository:** `/tmp/hotbando-master03-audit` (branch `master_03`, dirty release candidate)  
**Date:** 2026-12-12  

---

## 1. Automated Checks Executed After Final Code Edits

| Check | Command | Result | Details |
| :--- | :--- | :--- | :--- |
| JavaScript Syntax | `node --check utils/routerProvision.js utils/portalRouterIdentity.js utils/hotspotLogout.js utils/mikrotik.js utils/expiryScheduler.js routes/zeroTouch.js routes/hotspotApi.js controllers/hotspotController.js` | **PASSED** (`exit 0`) | 8 edited JS files valid |
| Frontend Build | `cd frontend && npm run build` | **PASSED** (`exit 0`) | Vite `v5.4.21` transformed 174 modules cleanly |
| Patch Hygiene | `git diff --check` | **PASSED** (`exit 0`) | Zero trailing whitespace or conflict markers |
| Package Size Budget (`RB2011` & `hAP ax2`, all passwords + PSK set) | Node script invoking `generateProvisionScript` + `createProvisioningPackage` | **PASSED** | `RB2011UiAS-2HnD`: `57,044` bytes; `hAP ax2`: `57,877` bytes (both `< 58,000` RouterOS 7.19 `/file get` limit) |
| Focused MikroTik A-Z Suite (`tests/mikrotikEndToEndAccess.test.js`) | `npx jest --runInBand tests/mikrotikEndToEndAccess.test.js` | **PASSED** (`13/13`) | Firewall rules, `immediate-gw` WAN fallback, NAT portal identity & anti-spoof, `FOR UPDATE` ad rewards, ClickPesa duplicate & invalid sig, `expireUserOnRouter`, `expiryScheduler`, confirmation script |
| Provisioning Scripts Suite (`tests/routerProvisionScripts.test.js`) | `npx jest --runInBand tests/routerProvisionScripts.test.js` | **PASSED** (`51/51`) | RB2011 legacy wireless guard, secret handling, DNS/RADIUS predicates, line sizes `<250`, package size limit |
| Complete Jest Backend Suite | `npx jest --runInBand` | **PASSED** (`0 failures`) | **55 suites passed, 1 skipped (55 of 56 total); 462 tests passed, 3 skipped, 0 failed (465 total)** |

---

## 2. Explicit Accounting of Skipped Tests

- **Suite skipped (2 tests):** `tests/mysql8Accounting.integration.test.js` — gated on `HB_MYSQL8_INTEGRATION === '1'` (live MySQL 8 container integration; not enabled during default in-memory unit run).
- **Test skipped (1 test):** `tests/wgPreflight.test.js` -> `real python3 cross-check -> the preflight refuses when the real rewrite drops a live peer`.

---

## 3. Untested Physical & Live Production Scope

The following items CANNOT be proven by Jest mocks or local Vite builds and remain **untested until operator execution**:
- Live TLS/NTP/Zero-Touch enrollment & `/import` on physical `RB2011UiAS-2HnD` (`D5AD0DD733CD`).
- Live WireGuard handshake (`wg0` on `104.248.252.18:51820` <-> `wg-hotbando`).
- Live phone Wi-Fi association to `bridge-hotbando`, DHCP lease, OS captive popup, ad-watch video playback over walled garden, real ClickPesa USSD push fulfillment, FreeRADIUS `1812/1813` auth/accounting in production MySQL, and real session cutoff at expiry/0-byte exhaustion.
