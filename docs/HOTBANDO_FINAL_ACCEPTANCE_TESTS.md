# HotBando master_03 — Final Acceptance Matrix

Status meanings: **FIXED AND TESTED** = local tests pass; **FIXED, NOT PRODUCTION-VERIFIED** = source correction only; **PRODUCTION VERIFIED** = observed in live environment; **BLOCKED** = required infrastructure, credentials, router or authorization unavailable; **NOT APPLICABLE** = not exercised for this release.

| Acceptance | Status | Evidence / remaining work |
|---|---|---|
| MySQL 8.0.46 fresh install | FIXED AND TESTED | Disposable instance; schema → business migration → HQ migration → views, including required ad/payout fields. |
| MySQL 8.0.46 upgrade/repeatability | FIXED AND TESTED | Disposable clone, synthetic row preserved, ordered migrations/views rerun twice. Production DB unchanged. |
| Production DB objects and app queries | BLOCKED | Last host snapshot lacks branches/views; current production access unavailable. |
| WireGuard network/address source alignment | FIXED, NOT PRODUCTION-VERIFIED | Source/Compose/FreeRADIUS share `WG_NETWORK`; live env must be rechecked. |
| WireGuard server public-key syntax and placeholder rejection | FIXED AND TESTED | New tests reject malformed, zero and placeholder key strings. Live identity matching remains blocked. |
| Peer allocation uniqueness / preservation | FIXED AND TESTED locally | Existing allocation/preflight regression suites; no live peer apply was performed. |
| Host watcher installed and status handoff fresh | BLOCKED | Last host snapshot reports watcher absent and status JSON unavailable; current SSH is blocked. |
| Failed peer apply never reports configured/online | FIXED AND TESTED locally | Provisioning and lifecycle regression suites; no live peer test. |
| Fresh, per-router WireGuard handshake controls online state | FIXED AND TESTED locally | Handshake tests cover stale/future/missing/foreign identity and no-handshake states. |
| Docker app port is not public; RADIUS binds to WG address | FIXED AND TESTED locally | Compose static tests and config parse pass. Host/cloud behavior not tested. |
| FreeRADIUS live service, SQL auth/accounting and NAS identity | BLOCKED | Host service and Compose service ownership conflict in historical snapshot; no actual packet/auth/accounting test. |
| External UDP 51820 reachability | BLOCKED | UFW/cloud rules and independent external probe unavailable. |
| MikroTik RouterOS provisioning and handshake | BLOCKED | No physical router was operated in this mission. |
| Captive portal/customer access | BLOCKED | Requires isolated unauthenticated client, working router/FreeRADIUS/network. |
| ClickPesa signature unit handling | FIXED AND TESTED locally | Raw-body regression tests exist; production provider callback/transaction unavailable. |
| ClickPesa production payment/fulfillment | BLOCKED | No production provider confirmation or subscriber entitlement test. |
| Full Jest suite after latest changes | FIXED AND TESTED | 44 suites passed, 1 skipped; 320 tests passed, 3 skipped, zero failures. |
| JavaScript syntax, Compose parse, diff whitespace | FIXED AND TESTED | Relevant syntax checks, both Compose parsers and `git diff --check` passed. |
| Live app revision and service health | BLOCKED | Historical checkout commit reported; image lacked revision label; current SSH denied. |

## Local test results from this execution

- Focused Jest: **7 suites / 42 tests passed**, zero failures.
- Compose config parse: **2/2 passed** using temporary dummy config, removed afterward.
- `node --check`: passed for changed JS/script/test files.
- `git diff --check`: passed.
- Full Jest suite: **44 suites passed, 1 skipped; 320 tests passed, 3 skipped, zero failures.**

## Required live end-to-end test

Run only in an approved maintenance window after identity, backup, host watcher, database, RADIUS, and firewall prerequisites pass:

1. Confirm the application revision and MySQL target without printing secrets or customer data.
2. Verify the host interface/key fingerprint and network match the app and RADIUS configuration.
3. Verify watcher preflight preserves every live peer and AllowedIP.
4. Register and approve a dedicated test MikroTik; confirm one descriptor and one peer only.
5. Confirm a fresh key-specific handshake before dashboard says online.
6. Confirm authorized subscriber PAP authentication and accounting start/interim/stop; verify the session row without exposing credentials.
7. Test captive portal using an unauthenticated isolated Wi-Fi client.
8. Exercise ClickPesa test callback and entitlement fulfillment with provider-supported test credentials.
9. Remove/revoke only the dedicated test router through an explicit revocation procedure and verify unrelated peers remain unchanged.
10. Restore or roll back according to the reviewed plan if any step fails.

Until every applicable production test passes, the release decision remains **NO-GO**.
