# HotBando Captive Portal & Customer Internet Access Audit

**Scope:** DNS interception, HotSpot redirect, Walled Garden, `/api/hotspot/*`, Ad-based Free Data Earning, Vouchers, ClickPesa Mobile Money, and FreeRADIUS Integration  
**Date:** 2026-12-12  

---

## 1. End-to-End Customer Flow (Unauthenticated Phone -> Internet)

1. Phone associates to `HotBando` SSID (`wlan1` -> `bridge-hotbando`) and receives DHCP IP in `10.5.50.100-10.5.50.200`, gateway `10.5.50.1`, DNS `10.5.50.1`.
2. OS captive portal probes (`connectivitycheck.gstatic.com`, `captive.apple.com`, `msftconnecttest.com`, `detectportal.firefox.com`, etc.) resolve to `10.5.50.1` via static DNS + forced DNS `dstnat` redirect (`53`).
3. MikroTik HotSpot (`hotbando-server` / `hotbando-profile`) intercepts unauthenticated HTTP probes and serves `hotspot/login.html`, which redirects to:
   `https://hotbandowifi.online/hotspot?router_id=<ID>&mac=$(mac)&ip=$(ip)`
4. Walled garden permits `hotbandowifi.online`, `www.hotbandowifi.online`, server public IP `104.248.252.18`, DNS (`udp/tcp 53`), and UI CDN assets while leaving OS probe hosts un-whitelisted so popup detection triggers reliably.
5. Portal establishes session via `GET /api/hotspot/session`:
   - **Critical NAT Fix Applied:** Previously `routes/hotspotApi.js` called `mikrotikService.resolveClientMAC(routerID, req.ip)` only. Because phones behind RB2011 `ether1` WAN NAT reach `hotbandowifi.online` with `req.ip` = router's public ISP WAN IP, `resolveClientMAC` always returned `null`, blocking every customer with `403 Please connect to HotBando WiFi first`.
   - **Fix:** `routes/zeroTouch.js` now records the router's authenticated public WAN NAT IP via `recordRouterObservedPublicIp(routerID, req.ip)`. When `resolveClientMAC(routerID, req.ip)` returns `null` AND `isRouterObservedPublicIp(routerID, req.ip)` is true AND `?ip=<localIp>` + `?mac=<reportedMac>` are supplied, `routes/hotspotApi.js` queries RouterOS `/ip/dhcp-server/lease`, `/ip/hotspot/active`, `/ip/hotspot/host`, and `/ip/arp` for `<localIp>`, requiring exact MAC match. External spoofed requests fail closed.
   - `session.hotspotClientIP` is preserved across `loginUser`/`register` session regeneration and used by `getDeviceStatus`, `disconnect`, and `logoutHotspotSession` to correlate RouterOS active sessions (`10.5.50.x`).

---

## 2. Package Activation, Vouchers & ClickPesa Payment Path

- **Registration:** Credits DB `free_bytes` (`default_free_data_mb`, fallback 10 MB) and calls `mikrotikService.addUserToRouter(mac, routerID, 0, freeBytes)`.
- **Vouchers (`hotspotController.voucher`):** Atomic `UPDATE vouchers SET is_used = 1 WHERE id = ? AND is_used = 0`, calls `extendUserPackage()`, pushes router allowance via `addUserToRouter`.
- **ClickPesa (`clickpesaController.js`, `clickpesaWebhookController.js`, `services/paymentFulfillment.js`, `services/paymentReconciler.js`):**
  - Verifies HMAC signature or webhook checksum (`401` if invalid; or fallback direct `queryPaymentStatus` when signature secrets absent).
  - Deduplicates via `payment_events` `(provider, provider_ref, event_type)` unique key + `clickpesa_transactions.processed` `FOR UPDATE` row lock.
  - Amount & currency mismatch throw inside transaction and roll back cleanly.
  - Only transactions initiated with `portal_identity_verified === true` trigger post-commit `addUserToRouter` (`12s` hard timeout outside DB lock).

---

## 3. Advertisement-Based Free Data Earning Audit

- **Flow Implemented:** `frontend/src/views/hotspot/Ads.vue` + `hotspotController.getAdsList`, `getAd`, `completeAd`.
- **Verification Controls Inspected:**
  - Must have verified current Wi-Fi identity (`requireWifi`).
  - `getAd()` records `req.session.ad_start = { ad_id, started_at }`.
  - `completeAd()` verifies `watched_duration >= 80%` of `ad.duration` AND wall-clock `Date.now() - started_at` elapsed.
  - **Concurrently Race & Stale Session Fix Applied:** Moved daily limit (`daily_ad_limit`), daily MB cap (`MAX_DAILY_AD_REWARD_BYTES = 500MB`), and 5-minute duplicate ad cooldown checks **inside** the DB transaction after `SELECT id, free_bytes, usage_until FROM users WHERE id = ? FOR UPDATE`, and computed `newFreeBytes` from the locked DB row instead of stale `req.session.hotbando_user.free_bytes`, then pushed `newFreeBytes` to RouterOS (`addUserToRouter`).
- **Frontend Bottom-Nav Logout Fix Applied:** `frontend/src/layouts/HotspotLayout.vue` now calls `POST /api/hotspot/logout` before clearing Pinia state (matching `Dashboard.vue`).
- **Ad Media Walled-Garden Caveat:** Ad videos/images hosted on `hotbandowifi.online` (`/uploads/...`) load cleanly for 0-byte users; externally hosted ad CDNs not listed in `serverWalledGardenRules()` would not load prior to earning data.
