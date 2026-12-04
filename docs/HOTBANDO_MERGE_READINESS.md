# HotBando Independent Review — Merge Readiness

**Review date:** 2026-12-04 (client time)
**Review branch:** `codex/independent-core-integrity-review-20261203`  
**Reviewed target commit:** `7a9eb848d1a9de82ba25cb822d6f9bb4a238e734`
**Base:** `origin/feature/hotbando-logic-reliability` at `58029608c685386b77a5727487afddd85323fb2e`  
**Decision:** **Not ready for production acceptance.** Local source repairs and tests are complete; critical live integration checks remain unavailable.

## Repairs completed against traced sources

This branch repairs the confirmed logout and delayed fulfillment identity fallbacks, the missing RADIUS usage migration, false-success provisioning responses, manager provisioning duplicate-add behavior, MAC-only RADIUS log correlation, uncapped ledger growth, and missing WAN route readiness checks. Exact code paths and tests are in [HOTBANDO_INCONSISTENCY_REGISTER.md](HOTBANDO_INCONSISTENCY_REGISTER.md).

Manager quick setup reconciles existing managed resources and fails on ambiguous duplicates. The separate generated provisioning script still replaces some HotBando-owned RouterOS configuration during import. That behavior must be checked for interruption and recovery on representative devices before production use.

RADIUS connection logs use DBI prepared statements with bound values and NAS, `Acct-Session-Id`, generation, and action keys. NAS-IP-Address is preferred to distinguish reused NAS-Identifier values. Closed ledger rows are retained for 400 days; rows idle for 30 days are marked abandoned. Reused IDs advance their generation only on a Start whose `Event-Timestamp` is newer than the prior close; ambiguous reuse is rejected for retry. Whether deployed RouterOS reliably supplies a suitable timestamp remains unverified.

The router setup path does not guess WAN addressing. It now requires an enabled IPv4 default route and the generated script stops before modifying a router that lacks one. This verifies route presence only; it does not prove WAN reachability, DNS, or customer internet access.

## Required before production acceptance

1. Apply both RADIUS migrations to a disposable database matching a deployed schema. Verify DDL compatibility, SQL query parsing, uniqueness, Start/Interim/Stop retries, row locking, retention, and rollback.
2. Confirm RouterOS `Acct-Session-Id` and `Event-Timestamp` behavior across reboot and validate that the newer-timestamp guard distinguishes new sessions from delayed Start retries.
3. Test manager quick setup twice, interrupted-run recovery, and generated script re-import on supported physical RouterOS v6/v7 hardware. Confirm managed changes do not remove unrelated configuration and measure client impact during re-import.
4. Configure the actual WAN on staging, then verify route, DNS, NAT, RADIUS, captive portal, and real customer-device internet traffic.
5. Exercise payment callbacks, logout, disconnect, and multi-device behavior with staging MySQL, FreeRADIUS, ClickPesa, router, and customer devices.

## Verification performed

Jest, frontend build, JavaScript/Perl syntax, and diff checks are recorded in [HOTBANDO_REGRESSION_REPORT.md](HOTBANDO_REGRESSION_REPORT.md). Unit/mocked tests cannot establish live RouterOS semantics, DDL/transaction behavior, FreeRADIUS query parser behavior, provider callbacks, or public internet forwarding. The MySQL server socket, FreeRADIUS daemon/radclient, physical router, and customer device were unavailable. The audit branch was pushed to GitHub; no merge or deployment occurred.

## Gate status

| Gate | Result | Evidence / limitation |
| --- | --- | --- |
| G0 repository integrity | Pass | Isolated branch from target SHA; no unrelated workspace changes. |
| G1 architecture understanding | Pass for inspected paths | Portal, payment, accounting, router provisioning, and customer state paths mapped. Production topology unavailable. |
| G2 root cause | Pass for source findings | Source defects reproduced with mocks/static contracts and exact evidence; deployed effects remain bounded. |
| G3 repair integrity | Pass locally | Corrections are covered by regression tests; generated-script effects still need hardware validation. |
| G4 test integrity | Pass locally / infrastructure incomplete | Full Jest, frontend build, syntax, and diff checks pass; MySQL/FreeRADIUS/router checks not run. |
| G5 cross-component consistency | Improved, operationally unverified | Backend, SQL, schema/migrations, and setup checks now share NAS/session and default-route contracts. |
| G6 operational safety | Partial | Retry-safe manager updates and truthful readiness improved; generated script re-import, session-ID reuse, and real internet path remain unverified. |
| G7 completion audit | Complete with negative production decision | Reports updated; branch pushed; no merge/deployment. |
