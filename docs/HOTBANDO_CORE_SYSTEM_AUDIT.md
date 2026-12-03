# HotBando Core System Audit

**Audit date:** 2026-12-03 (client time)
**Checkout:** `/home/malochief/Downloads/production_fixes`
**Branch:** `codex/reliability-audit-20261203`
**Scope status:** Source-level audit with focused correction; production and hardware behavior remain outside this checkout.

## Existing audit material

The source-derived architecture, user flows, feature status, prior known issues, and verification limits are documented in [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md), [END_TO_END_FLOWS.md](END_TO_END_FLOWS.md), [FUNCTIONALITY_AUDIT.md](FUNCTIONALITY_AUDIT.md), [FAILURE_REGISTER.md](FAILURE_REGISTER.md), and [VERIFICATION_REPORT.md](VERIFICATION_REPORT.md). Those documents predate this pass and should be read with the delta below.

## This pass: customer connection state

The hotspot dashboard previously inferred “Connected” from a valid entitlement and browser/router identity or Wi-Fi state (`frontend/src/views/hotspot/Dashboard.vue`). Those signals establish eligibility and portal association, not an active RouterOS HotSpot session. The backend already contained `hotspotController.getDeviceStatus`, but it was not mounted as a route.

The handler is now exposed as `GET /api/hotspot/device-status` behind `requireWifi`. It checks `/ip/hotspot/active/print` for the session MAC. The dashboard uses that result for its connection indicator. A successful empty session list means `disconnected`; inability to query RouterOS means `unknown`/HTTP 503. This endpoint proves an active HotSpot session only. It does not prove forwarding, NAT, WAN routing, DNS, or internet reachability.

## Architecture boundary and unresolved audit areas

The implementation is an Express/Vue application using MySQL, with FreeRADIUS, ClickPesa, and MikroTik integrations. The supplied deployment handover references PostgreSQL and a different repository/branch identity; actual production source and database remain unverified. The checked-in tests primarily mock external systems. No physical router, live RADIUS exchange, live payment callback, production DB, or customer internet path was available for this audit.

This is not evidence that every workflow in the mission checklist has been physically or exhaustively validated. Treat prior audit documents as code-level inventory, and the verification report as the authority for what actually ran.
