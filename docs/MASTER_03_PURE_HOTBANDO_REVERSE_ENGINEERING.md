# `pure_hotbando` reverse-engineering notes

## Scope and source limits

The development repository is a separate PostgreSQL/Supabase and Render implementation. Its checked-out source tree had local uncommitted work during comparison; only committed source and tests can be treated as reproducible evidence. This comparison does not copy or promote uncommitted changes.

## Useful engineering patterns identified

| Area | Useful pattern | `master_03` adaptation |
|---|---|---|
| Router identity | Stable identity based on verified router serial and duplicate prevention | Keep the production MySQL `mikrotiks` row and existing registration lifecycle; do not import Supabase schema/auth assumptions |
| Owner approval | Separate registration from owner approval and peer activation | Retain the pending/configuring/configured flow in `utils/routerProvision.js` |
| Peer safety | Host owns privileged WireGuard configuration; app hands off public descriptors | Retain the DigitalOcean `wg0` and descriptor/watcher boundary; strengthen identity verification |
| Status | Distinguish heartbeat from WireGuard handshake | Keep separate MySQL heartbeat and host handshake evidence; require fresh host identity before reporting peer online |
| Diagnostics | Stable error codes and request correlation | Retain `master_03` logging conventions and avoid credentials in logs |
| Router scripts | Idempotent, fail-closed checks before configuration | Keep RouterOS 7-safe generation and existing migration/DNS guards; require physical RB2011 verification |
| Address allocation | Read all known allocations and fail instead of selecting a fallback | Retain DB + descriptor + host allowed-IP checks and add MySQL-enforced uniqueness |

## Features not transplanted

Supabase/PostgreSQL adapters and migrations, Render-specific environment/deploy setup, Supabase auth/RLS policies, a remote HTTPS agent endpoint, and temporary WireGuard connectivity are not compatible drop-ins for this deployment. The host interface, private key, database and network remain DigitalOcean/MySQL-owned.

## Evidence classification

The comparison used repository source and automated tests. It does not certify production use of the development implementation. Files existing in `pure_hotbando` were not considered proof of successful behavior unless code paths and tests supported the feature. Customer payments, full captive-portal flow and physical router behavior still require provider/device integration tests in the production architecture.

## Adapted in this change set

## Required subsystem review checklist

| Area reviewed | Portable value | Classification for this branch | Runtime proof still required |
|---|---|---|---|
| Backend architecture | Express route/service separation | DIRECTLY COMPATIBLE | Production process/build identity |
| Frontend architecture | Dashboard component behavior | ADAPTABLE | Build and browser tests on deployed assets |
| Database schema | Explicit constraints and state transitions | ADAPTABLE | MySQL migration on disposable clone and verified production revision |
| Authentication/authorization | Fail-closed authorization, redacted diagnostics | ADAPTABLE | Live session/role tests; no credential access in this mission |
| Router enrollment | Stable identity, idempotent registration | DIRECTLY COMPATIBLE | New test router on the production MySQL schema |
| Router provisioning | Explicit owner approval and status transitions | DIRECTLY COMPATIBLE | Host watcher + router import test |
| Router lifecycle | Separate pending/configuring/configured/revoked states | DIRECTLY COMPATIBLE | Live status reconciliation and recovery test |
| Router heartbeat | Treat heartbeat as its own signal | DIRECTLY COMPATIBLE | Authenticated poll from an authorized router |
| Fleet monitoring | Combine database and runtime evidence | ADAPTABLE | Dashboard parity with handshake and offline/recovery tests |
| WireGuard management | Host-owned private key, public descriptor handoff | ADAPTABLE | Existing DO host identity and watcher are currently blockers |
| Host agent | Authenticated remote agent boundary | REQUIRES REIMPLEMENTATION | Production target uses local watcher; no development remote agent copied |
| MikroTik communication | RouterOS-compatible polling and configuration | DIRECTLY COMPATIBLE | RB2011/RouterOS 7.19 execution required |
| HotSpot | Isolated, repeatable captive setup | DIRECTLY COMPATIBLE | Unauthenticated Wi-Fi client test |
| Captive portal | Entitlement-aware portal redirect and assets | ADAPTABLE | Real redirect, walled-garden, voucher/ad/pay test |
| FreeRADIUS | MySQL-backed RADIUS accounting/auth | DIRECTLY COMPATIBLE | Live Access-Accept/Reject and Accounting packets |
| Payments | Idempotent provider fulfillment | ADAPTABLE | Provider sandbox callback/settlement test |
| Customer subscriptions | Expiry and entitlement enforcement | ADAPTABLE | End-to-end test with RADIUS/portal enforcement |
| Usage enforcement | Event/accounting-driven limits | ADAPTABLE | Real usage and limit boundary test |
| Background jobs | Retry, reconcile, recover after restart | ADAPTABLE | Restart/failure-injection test on production topology |
| Error/recovery handling | Stable safe errors and rollback | ADAPTABLE | Host watcher failure/rollback drill and monitored router retry |

These are compatibility classifications, not a claim that every subsystem was rebuilt or verified in this change set. Exact blockers are tracked in `MASTER_03_REMAINING_BLOCKERS.md`.

## Adapted in this change set

1. Fresh host status must identify `wg0`, its address/subnet, listen port and valid public key.
2. A configured public key that disagrees with the host is rejected.
3. Missing, malformed, stale or blocked host status fails closed.
4. A status bind source that is a directory is read as `status.json` without deleting it.
5. The watcher publishes the additional public identity fields atomically and reports apply failures.
6. MySQL enforces uniqueness of non-empty router tunnel addresses after a guarded migration.

These are local code and test results, not deployment or live-system proof.
