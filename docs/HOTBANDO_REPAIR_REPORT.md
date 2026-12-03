# HotBando Repair Report

## Dashboard active-session state

- **Root cause:** Dashboard rendered connection success based on entitlement and portal/router association. A source handler that queried active RouterOS sessions existed but was not reachable by the frontend.
- **Repair:** Added `GET /api/hotspot/device-status` behind the existing Wi-Fi gate. The controller directly queries RouterOS, normalizes MACs, returns `active_session` or `disconnected`, and returns `unknown`/503 on query failure. Dashboard connection status now uses this endpoint. Successful provisioning is described as awaiting session verification until an active session is observed.
- **Files:** `routes/hotspotApi.js`, `controllers/hotspotController.js`, `frontend/src/views/hotspot/Dashboard.vue`, `tests/hotspotDeviceStatus.test.js`.
- **Compatibility:** Existing login, entitlement, connect, and disconnect routes remain. The status response only adds a read endpoint and does not change payment or entitlement state.
- **Limit:** Active RouterOS session does not establish that internet forwarding, NAT, route, DNS, or WAN works.

## Prior repair set

RADIUS accounting, expiry scheduler, request correlation, and agent tracing guidance were previously applied on this working branch. See `FAILURE_REGISTER.md`, `VERIFICATION_REPORT.md`, and `erro_trace_skills.md`; those changes were not duplicated in this pass.
