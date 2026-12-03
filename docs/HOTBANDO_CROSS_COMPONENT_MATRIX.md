# HotBando Cross-Component Matrix

| Operation / state | Frontend | API / middleware | Controller / service | Authoritative evidence | Boundary |
| --- | --- | --- | --- | --- | --- |
| Customer account login | `frontend/src/views/hotspot/Login.vue` | `POST /api/hotspot/login` | `hotspotController.loginUser` | Application credential validation and web session | Does not by itself prove RADIUS acceptance or internet access. |
| Portal/router association | Hotspot store + portal entry | `GET /api/hotspot/session` | `routes/hotspotApi.js`, router candidate utilities | Registered router identity and session context | Does not prove RouterOS API health or an active user session. |
| Entitlement | Dashboard / Subscribe | `GET /api/hotspot/dashboard` | Dashboard DB query; payment fulfillment and entitlement helpers | `usage_until`, free bytes, paid balance | Grants eligibility; does not prove connectivity. |
| HotSpot session | Dashboard `refreshConnectionStatus()` | `GET /api/hotspot/device-status` + `requireWifi` | `hotspotController.getDeviceStatus` → RouterOS active-session print | Active session MAC matches the caller’s normalized session MAC | Proves RouterOS reports a session; not internet reachability. |
| Router unavailable while checking session | Dashboard shows status unavailable | Same status endpoint | RouterOS API connection/query throws | HTTP 503 with `connectionStatus: unknown` | Must not be represented as disconnected or connected. |
| Payment → entitlement | Subscribe flow | ClickPesa routes/webhooks/status | ClickPesa controllers → `services/paymentFulfillment.js` | Verified provider state and transactional fulfillment flag | Live provider behavior is not independently verified; see `FUNCTIONALITY_AUDIT.md`. |
| RADIUS accounting | RouterOS NAS | UDP 1813 | FreeRADIUS site + `HotBandoAccounting.pm`/SQL | Locked account row and persisted counter delta | Prior source fixes are covered by tests; live NAS/database behavior is unverified. |

## Identity/state contract

Portal association, entitlement, configured RouterOS user, active HotSpot session, and internet reachability are separate facts. Components must not promote one state to another without querying the system that owns that state.
