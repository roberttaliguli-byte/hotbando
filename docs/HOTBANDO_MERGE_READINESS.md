# HotBando Independent Review — Merge Readiness

**Review date:** 2026-12-03 (client time)  
**Review branch:** `codex/independent-core-integrity-review-20261203`  
**Reviewed target commit:** `1753baae14c470fe4fda332968fcffe82ece08cb`  
**Base:** `origin/feature/hotbando-logic-reliability` at `58029608c685386b77a5727487afddd85323fb2e`  
**Status:** **Not ready for production acceptance.** This is a source/test review, not a release approval.

## Review conclusion

The changes in this branch address confirmed defects around historical device identity during logout and delayed fulfillment, missing upgrade migration for RADIUS accounting, false-positive router setup success, RouterOS v7 WiFi interface discovery, and reuse of a timed-out RouterOS connection. Mocked regression tests cover the affected contracts.

Four source findings remain open: router-manager setup is not safely idempotent; SQL connection logs use MAC-only correlation rather than a session key; the RADIUS usage ledger needs retention and NAS identity uniqueness policy; generated router provisioning does not configure a WAN address or default route. Their evidence and severity context appear as HBC-FU-006 and HBC-FU-008..010 in the [inconsistency register](HOTBANDO_INCONSISTENCY_REGISTER.md).

## Required before production acceptance

1. Make router provisioning converge safely on retries, including duplicate resources and partially completed setup; test first run, second run, and interrupted-run recovery on representative RouterOS versions.
2. Correlate connection-log start/interim/stop records by a stable NAS plus `Acct-Session-Id` key and verify duplicate packet handling.
3. Define and implement usage-ledger retention/closure and guarantee NAS identity uniqueness (or use a collision-safe key); exercise session-ID reuse behavior.
4. Document the WAN/default-route prerequisite or add explicit setup/verification for WAN, routing, DNS, and client internet traffic.
5. Apply the new migration to a disposable database matching an existing deployment and verify accounting writes, locking, and rollback behavior.
6. Run quick setup and end-to-end portal, RADIUS, payment, logout, disconnect, and internet traffic checks on supported physical RouterOS v6/v7 devices and a staging FreeRADIUS/MySQL deployment.

## Verification performed

Checks and results are recorded in [HOTBANDO_REGRESSION_REPORT.md](HOTBANDO_REGRESSION_REPORT.md). Fakes/unit tests cannot prove live RouterOS command semantics, real SQL locking/DDL behavior, provider callbacks, or internet forwarding. No branch push, merge, production deployment, or migration application is part of this review.

## Gate status

| Gate | Result | Evidence / limitation |
| --- | --- | --- |
| G0 repository integrity | Pass | Isolated branch is based on the fetched target SHA; no unrelated changes. |
| G1 architecture understanding | Pass for inspected paths | Portal, logout, payment fulfillment, RADIUS authorization/accounting, and provisioning paths are mapped. Production topology is unavailable. |
| G2 root cause | Pass for source-confirmed items | Findings separate confirmed source behavior from unverified deployed impact. |
| G3 repair integrity | Pass locally | Corrections have regression tests and the full suite passes; physical RouterOS compatibility remains open. |
| G4 test integrity | Pass locally / infrastructure incomplete | Jest, build, syntax, and diff checks pass; database, daemon, and device tests were unavailable. |
| G5 cross-component consistency | Partial | Current-device identity and accounting profile contract align. RADIUS SQL connection-log correlation and WAN prerequisites remain. |
| G6 operational safety | Partial | No historical logout target and no false setup success. Retry-safe provisioning is unresolved. |
| G7 completion audit | Complete with negative merge decision | Reports updated; branch remains local. Production merge readiness is not established. |
