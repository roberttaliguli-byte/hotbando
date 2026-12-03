# HotBando Inconsistency Register

## HBC-UI-001 — Dashboard conflated entitlement/router association with active connection

| Field | Evidence |
| --- | --- |
| Severity / category | Medium / UI and API contract |
| Workflow | Customer hotspot dashboard connection indicator |
| Affected code | `frontend/src/views/hotspot/Dashboard.vue`; `controllers/hotspotController.js`; `routes/hotspotApi.js` |
| Expected | “Connected” is shown only when RouterOS reports an active HotSpot session for the customer device. Router query failure is shown as unknown. |
| Actual before fix | Dashboard treated active entitlement plus router identity/Wi-Fi association as connected. The controller’s active-session status handler was not mounted. |
| Root cause | UI inferred a network session from account entitlement and portal context; the available backend session check had no route. |
| Execution trace | `loadData()` → `/dashboard` → entitlement/router fields → inferred `connected`; no RouterOS active-session read was performed. |
| Evidence | Source inspection of `Dashboard.vue` (prior logic), `getDeviceStatus`, and `routes/hotspotApi.js`; regression tests exercise matching/no-match/error outcomes. |
| Correction | Mount authenticated `GET /device-status`; query RouterOS active sessions and compare normalized MACs; drive the UI indicator from that result. |
| Regression coverage | `tests/hotspotDeviceStatus.test.js`: active session, no matching session, RouterOS unavailable. |
| Confidence / status | Confirmed from source; corrected and locally tested. Actual router response is unverified. |

An active HotSpot session is not proof of internet access. The product must continue to distinguish session state from firewall, NAT, route, DNS, and WAN reachability.

Earlier confirmed RADIUS accounting findings are in [FAILURE_REGISTER.md](FAILURE_REGISTER.md).
