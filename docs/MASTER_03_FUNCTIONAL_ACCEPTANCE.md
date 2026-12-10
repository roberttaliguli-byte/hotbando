# `master_03` functional acceptance

## Scoring method

The target is approximately 80%, but a feature earns verified points only when its required acceptance evidence exists. Automated unit/API tests with mocks prove code behavior only; they do not earn a live-integration point for MySQL, WireGuard, RouterOS, captive portal, RADIUS, or payments. Ten domains have equal weight (10 points each), covering: MySQL, deployment, WireGuard, enrollment, router delivery, heartbeat/fleet, HotSpot, RADIUS, payments/entitlements, and recovery/operations. A domain earns its 10 points only after its documented acceptance test passes at the required live scope. Partial or source-only evidence is listed but scores zero. This avoids presenting unverified functionality as working.

## Acceptance table

| Domain (10 points) | Current classification | Local evidence | Required evidence for points |
|---|---|---|---|
| MySQL production schema/migrations | PARTIALLY WORKING | Allocator tests; new migration contract tests | Apply to disposable MySQL 8 and production backup; duplicate and index checks |
| DigitalOcean deployment | BLOCKED | Compose/source checks | Identify deployed revision, validate mounts/UIDs and run health checks |
| Existing WireGuard hub | BLOCKED | Status-validator tests; read-only audit | Align env with live identity, install watcher, fresh status, preserve preexisting peers |
| Registration/identity/owner approval | IMPLEMENTED BUT NOT INTEGRATION-TESTED | MySQL-mocked registration/approval tests | Run against disposable MySQL schema and an authorized test router |
| Router configuration delivery | IMPLEMENTED BUT NOT INTEGRATION-TESTED | Generated-script/poll tests | RB2011 RouterOS 7.19 execution without disturbing production users |
| Heartbeat and fleet state | PARTIALLY WORKING | Source tests for heartbeat/status paths | Separate heartbeat from recent handshake; live dashboard verify across outage/recovery |
| HotSpot/captive portal | NOT VERIFIED | Source and unit-level coverage only | Isolated unauthenticated Wi-Fi client through login, purchase/ad path and access grant |
| FreeRADIUS | NOT VERIFIED | Existing regression tests | Live Access/Accounting exchanges and MySQL entitlement update |
| Payments/usage | NOT VERIFIED | Existing source tests only | Provider sandbox callbacks, idempotency, settlement and enforcement test |
| Recovery/operations | PARTIALLY WORKING | Local rollback/status/descriptor tests | Host restart, watcher apply/rollback, router reboot and controlled recovery drill |

## Score

**Verified production-functional capability: 0/100 (0%).** This is an evidence score, not a claim that the product contains no functionality. The strict score is zero because no current live integration acceptance was run; the audit found production blockers for the WireGuard path, and no live customer/router/payment evidence was collected in this implementation session. The 80% target is not met. Local automated results are separately reported in `MASTER_03_TEST_REPORT.md`.

## Hardware baseline

The approved physical test target is RB2011UiAS-2HnD, MIPSBE, RouterOS 7.19. It remains unverified for this patch because no router was touched.
