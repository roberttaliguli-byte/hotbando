# HotBando Customer Internet Expiry & Enforcement Audit

**Scope:** `utils/expiryScheduler.js`, `utils/mikrotik.js`, `freeradius/perl/hotbando_auth.pl`, `freeradius/sql-views.sql`, `controllers/hotspotController.js`  
**Date:** 2026-12-12  

---

## 1. Enforcement Architecture

HotBando uses two complementary layers:
1. **FreeRADIUS (`hotbando_auth.pl`):**
   - Authorizes & authenticates only `role = 'customer' AND is_active = 1` with either `usage_until > NOW() AND (paid_data_limit_bytes = 0 OR paid_bytes_remaining > 0)` OR `free_bytes > 0`.
   - Sets `Session-Timeout` (`usage_until - NOW()`) and `Mikrotik-Total-Limit` / `Mikrotik-Total-Limit-Gigawords` in `post_auth`.
   - Deducts accounting deltas atomically in `accounting` (`Start` / `Interim-Update` / `Stop`, 30s interim intervals configured on `hotbando-profile`) with replay-safe cumulative counter math (`Event-Timestamp` + `session_generation` + `FOR UPDATE`).
2. **Backend Enforcement (`utils/expiryScheduler.js` & `utils/mikrotik.js`):**
   - Because HotBando routers do not run RADIUS CoA/DM (`radius incoming`), `expiryScheduler` is responsible for disconnecting active sessions when packages expire or quotas drain, and `_addUserToRouterImpl` creates local `/ip/hotspot/user` entries on the router for immediate captive-portal UX.

---

## 2. Critical Enforcement Gaps Found & Repaired

| Defect | Risk Before Repair | Fix Implemented | File(s) |
| :--- | :--- | :--- | :--- |
| **EXP-01:** `expiryScheduler` only ran `/ip/hotspot/active/remove` without removing local `/ip/hotspot/user` or `/ip/hotspot/host` | Local `/ip/hotspot/user` `limit-uptime` counts connected time, not wall clock `usage_until`, and often had `limit-bytes-total=0`. An expired user reconnecting by MAC would log back in locally via `/ip/hotspot/user` without querying FreeRADIUS! | Added `mikrotikService.expireUserOnRouter(mac, routerID)` to drop `/ip/hotspot/active`, remove matching `/ip/hotspot/user` (`?mac-address=` and `?name=`), and clear `/ip/hotspot/host` | `utils/mikrotik.js`, `utils/expiryScheduler.js` |
| **EXP-02:** `expiryScheduler` ignored data-capped paid plans whose `paid_bytes_remaining <= 0` while `usage_until` was still in the future | Paid quota users whose bytes hit `0` via RADIUS accounting remained connected on RouterOS until `usage_until` expired | Extended `disconnectExpiredUsers()` query and JS predicate to include `(paid_data_limit_bytes > 0 AND paid_bytes_remaining <= 0)` and `is_active = 0` | `utils/expiryScheduler.js` |
| **EXP-03:** `expiryScheduler` ignored free/ad-tier users (`usage_until IS NULL`) after RADIUS accounting drained `free_bytes` to `0` | Free users with local `/ip/hotspot/user` could linger connected when `free_bytes` hit `0` | Added exhausted free-tier check (`package='KARIBU HOT BANDO' AND usage_until IS NULL AND last_free_used IS NOT NULL AND free_bytes <= 0`), kicking router access and clearing `last_free_used = NULL` without touching `free_bytes` | `utils/expiryScheduler.js` |
| **EXP-04:** `suspendCustomer` & `deleteCustomer` updated DB without kicking active RouterOS sessions | Suspended/deleted customers kept active Wi-Fi access until lease timeout | Added best-effort `mikrotikService.expireUserOnRouter` calls in `suspendCustomer` & `deleteCustomer` | `controllers/hotspotController.js` |

---

## 3. Remaining Production Verification Boundary

Real FreeRADIUS `radtest`, MikroTik 30s `Interim-Update` accounting byte deduction against physical `RB2011`, and real phone captive-portal auto-cutoff at `0 bytes` / expiry require live physical router + VPS testing and remain **UNTESTED ON PHYSICAL HARDWARE**.
