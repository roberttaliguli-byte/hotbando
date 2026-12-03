# HotBando Repair Report

**Follow-up branch:** `codex/core-integrity-followup-20261203`
**Starting point:** clean `f386b2813c8c4db4907f1781fbe568ef359f0671`
**Release/deployment:** none. The mission explicitly forbids deployment; no push, merge, production change, or migration was performed.

## HBC-001 — Typed RouterOS command result

- Added `RouterOSOperationError` codes for per-write timeout, operation timeout, malformed print result, write failure, router connection failure, and explicit offline state in `utils/mikrotik.js`.
- Print deadlines now reject instead of resolving as `[]`; only a valid empty result (including RouterOS `!empty` normalization) is an empty collection.
- `getActiveSessions()` and `getHotspotUsers()` propagate read failures. Admin router handlers now preserve service `success:false` responses for active sessions, hotspot users, bindings, interfaces, and logs.
- Timeout/malformed failures no longer fall through to default hotspot profile/server selection. MAC auth setup must be verified before the user setup operation reports success.
- Router removal now verifies absence after removing rows and returns false if a session remains. Connection status distinguishes explicit DB offline from an unknown/unreachable router.

## HBC-002 — Unknown versus disconnected

- `getDeviceStatus()` requires current identity and returns HTTP 503 `connectionStatus: unknown` for missing/stale identity, RouterOS failure, or malformed session rows.
- A valid empty print or valid rows with no current MAC+IP match are the only disconnected outcomes.
- Frontend still labels the account Connected only for an active current HotSpot session. That does not assert internet reachability.

## HBC-003 — Current identity instead of historical binding

- `collectRouterCandidates()` no longer includes `user.last_router_id`.
- `/api/hotspot/session` only reuses server session router context when the saved client IP is the current request IP. It resolves the current request IP to a MAC on the selected registered router and rejects a mismatch with a reported MAC; absent/unavailable identity clears current router/MAC/on-Wi-Fi flags.
- `requireWifi` no longer promotes an old account router because its DB status is online. It requires current verified session identity and the same client IP, and clears stale session identity on mismatch.
- Login, registration, connect, status, and disconnect do not fall back to the account's historical MAC/router for current authorization or router operations.
- Active-session checks and disconnect target both current MAC and IP so an old session on the same router/MAC at a different client IP is not treated as this device.

## HBC-004 — Verified disconnect

- `removeUserFromRouter` is idempotent only when a valid RouterOS print proves the target MAC+IP absent. It removes the current target, then queries again; a remaining row is failure.
- Controller responds with 200 only after verified absence, 409 if a recheck finds it active, and 503/unknown when router state cannot be verified.
- Dashboard state changes only on a successful API response; failure leaves state unconfirmed.

## HBC-005 — RADIUS post-auth fail closed

- `post_auth()` rejects absent username, failed/empty allowance lookup, thrown DB/query errors, and no-current-allowance states.
- `authorize()` and `authenticate()` convert unexpected Perl/database exceptions into an explicit reject instead of letting an exception escape the RADIUS module.
- Valid active unlimited, active capped, and free/ad allowances retain their appropriate reply attributes. Expired paid bytes do not mask active free bytes.
- `RLM_MODULE_REJECT` is used for a definite Access-Reject. The FreeRADIUS project documents this return as an immediate reject ([FreeRADIUS module return codes](https://wiki.freeradius.org/contributing/Modules3)).

## Prior fixes preserved

The existing RADIUS accounting row-lock/delta behavior, single-writer scheduler correction, request correlation, agent tracing guide, ClickPesa implementation, and earlier audit docs were preserved. This follow-up does not change payment-provider code or schema.

## Files changed in this follow-up

`utils/mikrotik.js`, `utils/portalRouterIdentity.js`, `routes/hotspotApi.js`, `controllers/hotspotController.js`, `controllers/adminController.js`, `freeradius/perl/hotbando_auth.pl`, and regression tests under `tests/`. The five required reports are updated under `docs/`.

Evidence and acceptance boundaries are in [HOTBANDO_INCONSISTENCY_REGISTER.md](HOTBANDO_INCONSISTENCY_REGISTER.md), [HOTBANDO_REGRESSION_REPORT.md](HOTBANDO_REGRESSION_REPORT.md), and [PHYSICAL_ROUTER_TEST_PLAN.md](PHYSICAL_ROUTER_TEST_PLAN.md).

## Independent follow-up review — 2026-12-03

Review branch: `codex/independent-core-integrity-review-20261203`, based on `1753baae14c470fe4fda332968fcffe82ece08cb`.

Additional corrections in this review:

- Logout only removes a RouterOS session when the current request has verified matching MAC/router/IP; web-session teardown is independent and reports router state honestly. Removed duplicate frontend logout request.
- Ad/voucher/package router actions and delayed payment auto-connect no longer fall back to historical account device binding. Async payment connection requires a verified device marker recorded at checkout.
- Added `database/migrations/20261203_add_radius_usage_sessions.sql` for existing installations.
- Router setup now reports partial write/verification failures, verifies required hotspot/DHCP/RADIUS/accounting/NAT state, and selects legacy wireless or RouterOS 7 WiFi interface from discovery.
- A per-write RouterOS timeout now evicts and closes its cached connection.

Unresolved source findings: router-manager provisioning is not safely idempotent; RADIUS SQL connection logs correlate by MAC rather than accounting session; usage ledger retention and NAS identity uniqueness need policy; generated provisioning does not configure WAN/default route. Detailed evidence and boundaries are in the inconsistency register and merge-readiness report. No database migration was applied to production, and no external push/deployment/merge occurred.

- Final cross-caller review found the guided setup wizard still hard-coded success after verification. Updated it to require successful hotspot/DHCP/RADIUS/accounting/NAT/WiFi checks and to mark/report failed setup truthfully. `tests/setupWizardQuickSetup.test.js` covers both verification outcomes.
