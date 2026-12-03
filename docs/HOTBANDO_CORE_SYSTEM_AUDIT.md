# HotBando Core System Audit

**Investigation date:** 2026-12-03 (client time)
**Repository:** `roberttaliguli-byte/hotbando` at `/home/malochief/Downloads/production_fixes`
**Follow-up branch:** `codex/core-integrity-followup-20261203`
**Verified starting HEAD:** `f386b2813c8c4db4907f1781fbe568ef359f0671`
**Base relation:** 3 commits ahead of `origin/feature/hotbando-logic-reliability`, 0 behind.

## Runtime architecture established from source

| Layer | Runtime files and responsibility |
| --- | --- |
| Browser application | Vue 3 SPA under `frontend/src`; hotspot router guard in `frontend/src/router/index.js`; hotspot session state in `frontend/src/stores/hotspot.js`; API transport in `frontend/src/api/client.js`. |
| HTTP server | `index.js` configures Express, proxy IP handling, sessions, middleware, mounted routes, static SPA, schedulers, and collector WebSocket. Hotspot routes mount at `/api/hotspot`. |
| Business/API | `routes/hotspotApi.js` contains portal session, Wi-Fi gate, dashboard/usage, notifications, and some payment recovery behavior. `controllers/hotspotController.js` owns customer login/registration/connect/disconnect and related operations. |
| Persistence | MySQL through `config/database.js` and `mysql2`; `database/schema.sql` and migrations describe the schema. The supplied handover's PostgreSQL statement is not supported by this checkout. |
| Router integration | `utils/mikrotik.js` manages RouterOS API reads/writes, sessions, hotspot users, and connection setup. `utils/routerProvision.js`, setup/auto-detect/router-fleet routes, collector tunnel, and RouterOS scripts cover distinct discovery/provisioning paths. |
| RADIUS | `freeradius/sites-available/hotbando` calls Perl authorization/post-auth/accounting in `freeradius/perl/hotbando_auth.pl`; SQL queries and the MySQL schema hold accounting records. |
| Payments | ClickPesa request/callback/status paths live in `routes/clickpesa.js`, ClickPesa controllers/utilities, and `services/paymentFulfillment.js` / `services/paymentReconciler.js`. The provider implementation is reported working and has not been altered in this follow-up. |
| Runtime operations | `utils/expiryScheduler.js`, router status/collector services, Docker Compose, Nginx, and WireGuard host scripts provide scheduled and deployment behavior. No production target is configured in this workspace. |

## Critical execution paths traced

### Customer portal and connection state

`MikroTik redirect → Vue router guard → hotspot store → GET /api/hotspot/session → registered router lookup + current-IP MAC observation → Express session → login/register → requireWifi → connect → RouterOS user provisioning → GET /api/hotspot/device-status → active-session MAC and IP match → dashboard state`

Portal eligibility, account entitlement, RouterOS user configuration, active HotSpot session, and internet forwarding are separate states. The status endpoint verifies only an active session for the current client MAC and IP on the current router. It does not verify NAT, route, DNS, WAN, or general internet access.

### Payment and entitlement

`Subscribe UI → ClickPesa initiation → transaction/reference → provider callback/status/reconciler → fulfillment lock/validation/transaction → package entitlement fields → optional post-commit RouterOS user update`

Existing audit evidence and limitations remain in [END_TO_END_FLOWS.md](END_TO_END_FLOWS.md) and [FUNCTIONALITY_AUDIT.md](FUNCTIONALITY_AUDIT.md). ClickPesa live callbacks and production activation were not exercised.

### FreeRADIUS and usage accounting

`RouterOS Access-Request → FreeRADIUS authorize/Perl lookup → authenticate → post-auth allowance revalidation/reply attributes → RouterOS decision`; usage then flows through SQL accounting and Perl cumulative-counter deltas into locked MySQL session/customer rows. Prior accounting fixes remain described in [FAILURE_REGISTER.md](FAILURE_REGISTER.md). This follow-up adds fail-closed post-auth revalidation; no live RADIUS or MySQL concurrency run was possible.

## Independently rechecked mission defects

The five source findings and repairs are recorded with execution evidence in [HOTBANDO_INCONSISTENCY_REGISTER.md](HOTBANDO_INCONSISTENCY_REGISTER.md). All five are confirmed source defects and have local regression coverage. None has been verified against production hardware or a live FreeRADIUS/MySQL service.

## Verification boundary and remaining system evidence

Jest and frontend build verify code paths and mocked contracts, not actual MikroTik behavior. This checkout has no authorized router, live RADIUS packets, production DB, ClickPesa credentials, customer client, or staging environment. Consequently the end-to-end DHCP, bridge, firewall, NAT, route, DNS, WAN, payment-provider, migration, and live-concurrency outcomes remain unverified. Exact operator checks belong in [PHYSICAL_ROUTER_TEST_PLAN.md](PHYSICAL_ROUTER_TEST_PLAN.md).

Historical source maps and audit notes are preserved in [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md), [END_TO_END_FLOWS.md](END_TO_END_FLOWS.md), [FUNCTIONALITY_AUDIT.md](FUNCTIONALITY_AUDIT.md), and [VERIFICATION_REPORT.md](VERIFICATION_REPORT.md). This report does not claim production verification or exhaustive physical testing.
