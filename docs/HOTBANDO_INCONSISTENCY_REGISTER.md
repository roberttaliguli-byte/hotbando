# HotBando Inconsistency Register

**Source-reviewed at:** `f386b2813c8c4db4907f1781fbe568ef359f0671` plus this follow-up's source changes.
**Classifications:** all HBC-001 through HBC-005 are confirmed from source; repairs are locally regression-tested. Live router/RADIUS/DB behavior remains unverified.

## HBC-001 — RouterOS print timeout was converted to an empty result

| Field | Evidence |
| --- | --- |
| Severity / category | High / RouterOS integration and API state contract |
| Workflow | Active session checks and every RouterOS print using the wrapped `conn.write()` |
| Source | `utils/mikrotik.js`, `_patchConnectionWrites`; consumers include `getDeviceStatus`, `getActiveSessions`, `getHotspotUsers`, hotspot provisioning, and admin router endpoints. |
| Expected | Valid empty print (`!empty`) returns `[]`; timeout, connection failure, or malformed result is a typed failure and cannot be interpreted as absence. |
| Actual before fix | Print timeout resolved as `[]`. `getDeviceStatus` treated it as a successful no-session result and returned HTTP 200 `disconnected`. Other helpers also swallowed errors into empty collections; some admin controllers ignored a service `success:false`. |
| Root cause / execution trace | `conn.write()` → deadline branch for commands containing `/print` → resolves `[]` → session checker sees no matching row → false disconnected. A timed-out query could also trigger fallback behavior in hotspot profile/server lookups. |
| Correction | Added `RouterOSOperationError` codes for write timeout, operation timeout, malformed response, write failure, connection failure, and explicit offline state. All command deadlines reject. Print results must be arrays. `!empty` normalization still produces a valid empty array. Session/user helpers propagate failures; admin endpoints honor failed service results; timeout-sensitive provisioning fallbacks rethrow typed failures. |
| Regression | `tests/mikrotikWriteTimeout.test.js`: non-empty/empty prints, real `!empty` channel normalization, connection error, print timeout, malformed print, late result, concurrent writes, mutation and operation deadlines; verifies session/user helpers propagate errors. |
| Status | **Confirmed, corrected, tests pass.** No real RouterOS timeout was induced. |

## HBC-002 — Missing router/MAC identity was reported as disconnected

| Field | Evidence |
| --- | --- |
| Severity / category | Medium / API state contract and UI |
| Workflow | `GET /api/hotspot/device-status` and dashboard connection indicator |
| Source | `controllers/hotspotController.js`, `getDeviceStatus`; `routes/hotspotApi.js`; `frontend/src/views/hotspot/Dashboard.vue`. |
| Expected | `active_session` only after matching RouterOS evidence; `disconnected` only after a successful, structurally valid print for a known current device/router; missing identity or query failure is `unknown`. |
| Actual before fix | Missing router or MAC returned HTTP 200 `disconnected`; the dashboard also inferred connection from entitlement and Wi-Fi/router context. |
| Correction | The endpoint returns HTTP 503 with `connectionStatus: unknown` when current identity is absent/stale, when RouterOS is unavailable, or when rows are malformed. A valid empty array or no matching MAC+IP returns `disconnected`. Dashboard status uses the endpoint result. |
| Regression | `tests/hotspotDeviceStatus.test.js` covers active, no matching row, missing/invalid/stale identity, malformed result, and router failure. |
| Status | **Confirmed, corrected, tests pass.** Active session does not prove internet access. |

## HBC-003 — Historical account binding could be reused as current device identity

| Field | Evidence |
| --- | --- |
| Severity / category | High / identity, authorization boundary, portal/API consistency |
| Workflow | Portal session → login/register → `requireWifi` → dashboard/device status/connect |
| Source | `utils/portalRouterIdentity.js`; `routes/hotspotApi.js` session and `requireWifi`; `controllers/hotspotController.js` login/register/connect; `frontend/src/stores/hotspot.js`. |
| Expected | Current router and device context must be tied to the current request/client. Router B/API failure, missing identity, or a new client IP must not fall back to Router A or the account's historical `last_router_id`/`mac_address`. |
| Actual before fix | Router candidates included the user's saved router; `/session` preserved old MAC on missing current MAC; `requireWifi` promoted a saved router binding to on-Wi-Fi when the DB said it was online; login/connect fell back to stored user MAC/router. |
| Root cause / execution trace | Second client request lacks identity or changes router → session/user fallback selects Router A → online DB status restores `onWifi` → controller may compare/use old MAC/session. |
| Correction | Historical account fields are excluded from current router candidates. Portal session observes the requesting IP's MAC through the selected registered router and stores identity/IP proof only on success. Missing/mismatching observation clears current identity. `requireWifi`, login/register, connect, device status, and disconnect require current verified session context and matching current IP. Active session matching uses both MAC and client IP. |
| Regression | `tests/hotspotPortalIdentityFlow.test.js` covers prior Router A state followed by a different device on Router B, Router B observation failure, outside/changed IP, spoofed MAC mismatch, and `requireWifi` rejection without restoring history. `tests/hotspotDeviceStatus.test.js` confirms a stale active session on a different IP is not the current device. |
| Status | **Confirmed, corrected, tests pass.** Router identity/header authenticity and proxy/IP assumptions still require deployment review. |

## HBC-004 — Disconnect could report success without a verified RouterOS result

| Field | Evidence |
| --- | --- |
| Severity / category | Medium / session lifecycle and API response |
| Workflow | Dashboard disconnect → `POST /api/hotspot/disconnect` → RouterOS active session removal |
| Source | `controllers/hotspotController.js`, `disconnect`; `utils/mikrotik.js`, `removeUserFromRouter` / `_removeUserFromRouterImpl`; dashboard `toggleConnection()`. |
| Expected | Already absent is idempotent success only after a valid empty/current session query. A removal is successful only after a follow-up query confirms the target session absent. Remaining active is not disconnected; RouterOS failure is unknown. Only the current client MAC+IP is removed. |
| Actual before fix | Controller ignored the service's boolean result and returned success. Service returned true after issuing removals without verifying the session disappeared. |
| Correction | Service verifies initial absence and post-removal absence; current-client disconnect filters by MAC and IP. Controller returns verified success, HTTP 409 when recheck finds the session active, or HTTP 503/unknown when verification fails. The frontend only clears state after successful response. |
| Regression | `tests/mikrotikDisconnect.test.js` covers idempotent absence, removal+verification, same MAC at a different IP, remaining session, and print failure. `tests/hotspotDisconnect.test.js` covers API success, active, unknown, idempotent recheck, and missing current identity. |
| Status | **Confirmed, corrected, tests pass.** No physical router disconnect was performed. |

## HBC-005 — RADIUS post-auth returned OK without a current allowance

| Field | Evidence |
| --- | --- |
| Severity / category | High / FreeRADIUS authorization and quota enforcement |
| Workflow | `authorize()` → authentication → `post_auth()` → reply attributes / Access-Accept |
| Source | `freeradius/perl/hotbando_auth.pl`, `_find_entitled_user`, `_load_allowance`, `authorize`, `post_auth`; `freeradius/sites-available/hotbando`. |
| Expected | No DB allowance row, a failed lookup, expired entitlement with zero free balance, or zero allowance must reject. Active unlimited packages remain accepted with session timeout and no byte cap. Capped paid/free packages receive the correct remaining byte cap. |
| Actual before fix | `post_auth()` returned `RLM_MODULE_OK` if `_load_allowance()` returned undef, potentially continuing post-auth without expected limits. A user could also expire between authorize and post-auth and receive no quota attribute. |
| Root cause / execution trace | Initial authorize succeeds → allowance reload fails or shows expired/zero state → post-auth returns OK with no attributes → later SQL continues. |
| Correction | Post-auth traps lookup errors, rejects missing/zero allowance, and revalidates current paid time/data or free bytes before emitting reply attributes. Free bytes remain usable after paid expiry; active unlimited is preserved. |
| Regression | `tests/radiusPostAuth.test.js`: DB unavailable at authorize/post-auth, thrown query, missing user, zero balance, expired paid, active capped, active unlimited, free/ad balance, and expired paid plus free. Official FreeRADIUS module return-code documentation states `RLM_MODULE_REJECT` immediately rejects. |
| Status | **Confirmed, corrected, tests pass.** No FreeRADIUS daemon or Access-Accept/Reject packet exchange was run. |

## Historical findings retained

The three prior accounting findings remain in [FAILURE_REGISTER.md](FAILURE_REGISTER.md): concurrent stale accounting reads; paid/free bucket mismatch; and duplicate scheduler deduction. Their source fixes and earlier tests remain intact. ClickPesa provider behavior remains protected and unmodified.

## Independent follow-up review — 2026-12-03

This section reviews target commit `1753baae14c470fe4fda332968fcffe82ece08cb` on the review branch `codex/independent-core-integrity-review-20261203`. It is four commits ahead of `origin/feature/hotbando-logic-reliability` and has no commits behind that base. Findings below extend the earlier HBC-001..005 review; they are separate IDs to preserve history.

### HBC-FU-001 — Logout could act on an account's historical device

- **Severity/status:** High; repaired in this review, regression tests added.
- **Evidence/root cause:** `routes/hotspotApi.js` and `routes/captivePortal.js` previously used `user.mac_address` and `last_router_id` without tying them to this request's verified client IP. A logout from device B could therefore remove device A's RouterOS session.
- **Repair:** Added `utils/hotspotLogout.js`; RouterOS removal requires current verified portal identity, matching IP, valid MAC and router. Web session destruction proceeds even if RouterOS is unavailable and reports disconnect status as disconnected/unknown/not attempted. Removed the duplicate GET logout sent by the frontend store after its POST.
- **Regression:** `tests/hotspotLogout.test.js`, `tests/hotspotCurrentTarget.test.js`; final test results are recorded in the regression report.

### HBC-FU-002 — Entitlement and delayed payment flows could target a historical router

- **Severity/status:** High; source paths repaired, regression coverage added.
- **Evidence/root cause:** Ad completion, voucher/package activation, and delayed ClickPesa fulfillment could use a user's saved MAC/router as if it identified the current client.
- **Repair:** Router actions now require current portal identity. Checkout records whether its device target was verified at initiation; asynchronous fulfillment only auto-connects a verified checkout target and does not revive old orders using account history. Public/session user payloads no longer expose historical binding as current-session identity.
- **Regression:** `tests/hotspotCurrentTarget.test.js`, `tests/paymentFulfillmentIdentity.test.js`, and the portal identity flow test. Provider callbacks/live fulfillment were not exercised.

### HBC-FU-003 — Existing database upgrades lacked the RADIUS usage ledger

- **Severity/status:** High for installations upgrading an existing database; migration added, live application unverified.
- **Evidence/root cause:** Fresh schema defines `radius_usage_sessions` and Perl accounting writes it, but no upgrade migration created the table. Existing installations do not necessarily rerun the initial schema.
- **Repair:** Added idempotent `database/migrations/20261203_add_radius_usage_sessions.sql`, aligned to the schema. `tests/radiusAccounting.test.js` checks the required columns and uniqueness contract.
- **Limit:** No MySQL instance was available to apply or verify the migration.

### HBC-FU-004 — Router provisioning could claim success without a complete configuration

- **Severity/status:** High; success and verification logic repaired, mocked tests added.
- **Evidence/root cause:** `utils/routerManager.js` treated any successful write as overall success and marked a router configured before read-back verification. Auto-detect quick setup also returned success when verification failed. The hotspot profile omitted RADIUS accounting/interim settings even though Perl usage accounting depends on accounting updates.
- **Repair:** Partial writes now fail truthfully; provisioning remains `configuring` until verification; quick setup marks failed on failed verification. Verification checks active hotspot/DHCP, RADIUS attached to the active profile, accounting/interim update, and masquerade. Profiles set accounting/interim values.
- **Regression/limit:** `tests/routerManagerProvision.test.js`; mock RouterOS only, no device firmware/hardware test.

### HBC-FU-005 — Quick setup assumed a legacy wireless interface name

- **Severity/status:** Medium; RouterOS v6/v7 interface selection added with mock coverage.
- **Evidence/root cause:** Quick setup assumed `wlan1`; many RouterOS v7 devices expose `wifi1` through the newer WiFi menu.
- **Repair:** Setup discovers interfaces and falls back from legacy wireless menu to RouterOS 7 WiFi menu on a typed unsupported-command error; it carries the selected interface into configuration and verification.
- **Regression/limit:** RouterOS 7 fake-response test in `tests/routerManagerProvision.test.js`; hardware variation remains unverified.

### HBC-FU-006 — Manager provisioning is not safe to rerun

- **Severity/status:** High operational risk; unresolved, source-confirmed.
- **Evidence/root cause:** `utils/routerManager.js` still issues repeated add operations for resources such as addresses, pools, DHCP networks/servers. A second setup can encounter duplicates and is now reported as failure rather than false success.
- **Impact:** Retrying partially completed setup is not guaranteed to converge. Do not treat quick setup as safely repeatable until resource discovery/update-or-create behavior is implemented and tested.
- **Verification:** Source inspection. No physical/router test.

### HBC-FU-007 — Timed-out RouterOS connection could remain cached

- **Severity/status:** Repaired in this review; regression added.
- **Evidence/root cause:** A timed-out `conn.write()` previously rejected its caller while leaving the same possibly wedged connection available for later operations.
- **Repair:** On per-write timeout, the connection is removed from the service cache and closed. Ordinary typed command failures do not invalidate it, preserving intentional fallback across RouterOS menus.
- **Regression:** `tests/mikrotikWriteTimeout.test.js` asserts eviction and close on timeout.

### HBC-FU-008 — RADIUS SQL connection logs correlate by MAC only

- **Severity/status:** Medium data-integrity issue; unresolved, source-confirmed.
- **Evidence:** `freeradius/sql/mysql/queries.conf` updates/inserts `user_connection_logs` using `Calling-Station-Id` without a session-key correlation. Multiple concurrent sessions for one MAC can overwrite/duplicate log records, and retries are not naturally idempotent.
- **Impact/limit:** This concerns connection-log accuracy; the separate Perl usage ledger handles balance deltas. Live SQL query behavior was not exercised.

### HBC-FU-009 — Usage ledger retention and NAS key uniqueness need deployment policy

- **Severity/status:** Medium operational concern; source-confirmed risks, deployed impact unverified.
- **Evidence:** `radius_usage_sessions` has no closed-session retention/cleanup path. Accounting identity prefers NAS-Identifier, while the schema's session uniqueness assumes that identity is unique across NAS devices.
- **Impact:** Ledger growth is unbounded in current code; duplicated NAS-Identifier values can collide, and session-ID reuse requires an explicit lifecycle policy. No fleet data/production scale evidence was available.

### HBC-FU-010 — Provision script does not configure WAN/default route

- **Severity/status:** Deployment dependency; source-confirmed, intent unverified.
- **Evidence:** `utils/routerProvision.js` declares `wanIface="ether1"` but only uses it in displayed information; this generated provisioning path does not configure a WAN address or default route.
- **Impact/limit:** Internet service depends on pre-existing/factory WAN configuration or external setup. This may be intentional; the mission's internet functionality cannot be considered proven without documenting and testing that prerequisite.

## Follow-up evidence index and classifications

| Finding | Classification / severity | Exact source and function | Reproduction and user/system impact | Regression and verification |
| --- | --- | --- | --- | --- |
| HBC-FU-001 | **CONFIRMED**, High | `utils/hotspotLogout.js:8-31` `currentPortalIdentity`, `:38-66` `logoutHotspotSession`; callers `routes/hotspotApi.js:357-359`, `:392-394`, `routes/captivePortal.js:78-80`. | Before repair, both hotspot logout paths called RouterOS removal with account history, without current IP. Reproduce device A stored on account, then logout from B; prior path could remove A. | `tests/hotspotLogout.test.js` (13 cases) and `tests/hotspotCurrentTarget.test.js` (3 cases) pass in full Jest run. Tests cover both methods, history-only identity, device B vs A, router failure, destroy failure, and repeated logout. |
| HBC-FU-002 | **CONFIRMED**, High | `controllers/hotspotController.js:57-62`, `:903-919`, `:1498-1522`, `:1620-1645`; `controllers/clickpesaController.js:152-165`; `services/paymentFulfillment.js:82-95`. | Before repair, entitlement router actions and asynchronous payment fulfillment could select historical MAC/router. Reproduce a customer whose old Router A binding differs from verified current Router B; the old fallback targeted A. | `tests/hotspotCurrentTarget.test.js`, `tests/paymentFulfillmentIdentity.test.js`, `tests/hotspotPortalIdentityFlow.test.js` pass. Payment provider/DB integration remains unverified. |
| HBC-FU-003 | **CONFIRMED**, High upgrade risk | `database/migrations/20261203_add_radius_usage_sessions.sql:1-17`; fresh schema `database/schema.sql:231-244`; Perl write path in `freeradius/perl/hotbando_auth.pl` (`accounting`). | Prior migration set lacked this table although upgraded instances may not re-run `schema.sql`; applying accounting on such an instance would fail at ledger write. | Static schema/migration contract test in `tests/radiusAccounting.test.js` passes. Applying DDL against MySQL and performing an accounting write are required regression checks but unavailable (server socket absent). |
| HBC-FU-004 | **CONFIRMED**, High | `utils/routerManager.js:428-452` `configureRouter`, `:458-560` `verifyConfiguration`; `routes/autoDetect.js:181-228` quick setup. | Prior success expression accepted partial writes and setup status moved to configured before read-back. RADIUS accounting also was not enabled by this manager path. Reproduce one failed write or missing read-back condition; old API could report success. | `tests/routerManagerProvision.test.js` (5 cases) passes, covering failed writes, pending state, missing verification elements, RADIUS/accounting/NAT, and verified configuration. RouterOS fake only. |
| HBC-FU-005 | **CONFIRMED**, Medium | `utils/routerManager.js:121-145`, `:405-425` `configureRouter`; `routes/autoDetect.js:182-189`. | Quick setup supplied `wlan1`; a RouterOS 7 radio named `wifi1` was not selected by old logic, so SSID/setup could target a nonexistent interface. | RouterOS 7 fake case in `tests/routerManagerProvision.test.js` passes. Physical firmware behavior remains unverified. |
| HBC-FU-006 | **CONFIRMED source behavior**, High operational risk | `utils/routerManager.js` `configureRouter`, especially repeated `/ip/address/add`, `/ip/pool/add`, DHCP network/server add commands; generated script in `utils/routerProvision.js`. | Run setup once, then rerun against the same router or resume after a partial write. Existing resources can produce duplicate errors; changed success logic will report failure rather than converge. Retry safety/customer impact was not physically reproduced. | No repeat-run convergence test exists. Required regression: run twice and recover from an interrupted midpoint while asserting one managed resource per role. Unresolved. |
| HBC-FU-007 | **CONFIRMED**, Medium | `utils/mikrotik.js:89-118` `_invalidateConnection` and `_patchConnectionWrites`. | A timed-out promise previously left a potentially wedged socket cached. Reproduce with a never-settling mock and assert eviction/close before the next operation. | `tests/mikrotikWriteTimeout.test.js` timeout eviction case passes; whole timeout suite passes in full run. Live socket behavior unverified. |
| HBC-FU-008 | **CONFIRMED source behavior**, Medium data integrity | `freeradius/sql/mysql/queries.conf:32-50` start, `:53-68` interim, `:71-89` stop. | Every start/stop is an INSERT; interim picks the latest `connect` row by MAC only. Two simultaneous sessions sharing a MAC or retrying start/stop can produce duplicate or misattributed connection logs. | No SQL integration regression is present. Required test: two distinct `Acct-Session-Id` values, interleaved interim/stop and duplicate packets. Balance accounting is separate. Unresolved. |
| HBC-FU-009 | **STRONGLY SUPPORTED**, Medium operational concern | `database/schema.sql:231-244`, migration `:4-17`; `freeradius/perl/hotbando_auth.pl` accounting key selection/write path; repository search found no retention/closure cleanup. | Ledger rows have no closed marker/retention policy; a NAS identity plus session ID forms the unique key. Unbounded growth is implied by current source. Duplicate NAS-Identifier collision and deployed scale impact depend on fleet configuration and were not observed. | Required: test unique NAS identity policy, session ID reuse/restart, and run a documented retention job on disposable DB. No live DB/fleet data. |
| HBC-FU-010 | **CONFIRMED source behavior; intent UNVERIFIED**, Medium deployment dependency | `utils/routerProvision.js:582-625` interface section declares `wanIface` and prints it; no WAN address/default-route command occurs in that section or generated setup. | Importing this script alone does not establish WAN route; customers require a pre-existing WAN/default route or external configuration. Whether that is an intentional operator prerequisite is undocumented. | No physical router/customer internet test. Required: document prerequisite or configure and verify WAN, route, DNS, then test client traffic. |

## Merge gate ledger

- **G0 repository integrity:** pass. Correct repository and isolated branch; target SHA and base relation recorded in the audit report; no unrelated files were modified.
- **G1 architecture understanding:** pass for the reviewed portal/logout/payment/RADIUS/router provisioning paths, with live-runtime components explicitly bounded.
- **G2 root cause:** pass for source-confirmed findings; physical deployment consequences are separated as unverified.
- **G3 repair integrity:** source changes are narrowly scoped; full local suite passes. Hardware compatibility remains unverified.
- **G4 tests:** local Jest/build/syntax/diff checks pass. Live DB/daemon/device checks blocked by unavailable infrastructure, not by test failure.
- **G5 cross-component consistency:** improved for current device target, checkout marker, RADIUS accounting settings, and setup verification. Open data-log and deployment prerequisites remain.
- **G6 operational safety:** logout cannot intentionally target account history; partial setup cannot claim success. Repeat provisioning safety remains open.
- **G7 completion:** reports and local branch are reviewable; production merge decision is **NOT READY TO MERGE** until remaining items in `HOTBANDO_MERGE_READINESS.md` are resolved or accepted and live validation occurs.

### HBC-FU-011 — Guided setup returned success after failed verification

- **Classification/severity:** CONFIRMED source defect; High (provisioning false success).
- **Exact source/function:** `routes/setupWizard.js` POST `/quick-setup/:routerID` handler; verification call and response block (reviewed lines 221-267 after this repair).
- **Root cause and path:** `configureRouter()` returned success when writes completed; the wizard called `verifyConfiguration()` but hard-coded `success: true` in its HTTP response and omitted the radio/interface requirements. A setup with missing required RouterOS state could therefore be shown as ready.
- **Impact:** An admin could proceed with incomplete hotspot provisioning.
- **Reproduction:** Mock successful writes and `verifyConfiguration({configured:false})`; the pre-repair response was success. The new route regression test reproduces the verification-failure branch.
- **Correction:** Wizard now verifies required RADIUS, accounting, NAT, hotspot/DHCP and selected WiFi/SSID; returns `success:false`, marks setup failed, and includes the failed verification details when any check fails.
- **Regression/verification:** `tests/setupWizardQuickSetup.test.js` covers failed and successful verification outcomes; full Jest result is recorded below after final run.

### Account expiry scheduler boundary (reviewed, not changed)

`utils/expiryScheduler.js`, `disconnectExpiredUsers()` uses the account's stored MAC/router to enforce package expiry and removes active rows matching that MAC. This is separate from user-initiated logout and appears to enforce an account-level entitlement. **Classification: UNVERIFIED policy question, not a confirmed defect.** If one account is intended to retain multiple simultaneous devices, confirm whether expiry should revoke every account session or only the stored device. No live multi-device policy evidence was available.
