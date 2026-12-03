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
