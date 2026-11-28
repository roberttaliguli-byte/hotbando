# HotBando stabilization integration plan

Snapshot date: 2026-11-28. Working branch: `hotbando-production-stabilization`, based on local `master_01` at `e5dbeab`. This is a local-only assessment: DNS resolution prevented a GitHub refresh, so the remote-tracking branch tips may be stale. No deployment or production infrastructure was accessed.

## Source-control assessment

- `master_01` and the working tree were clean before creating this branch.
- Local `master_01` and `origin/master_01` both point to `e5dbeab`.
- Cached `origin/feature/hotbando-logic-reliability` points to `8d89f69` and is based on `d9f4d4c` (`origin/master`), not on `master_01`.
- The feature branch contains five unique commits (`076648d`, `2281647`, `887aa4b`, `9df3d83`, `8d89f69`). None is in `master_01`.
- No push, force operation, or change to `master`/`master_01` was performed.
- `.env.production` is tracked. Its contents were deliberately not opened, printed, staged, or modified. Treat it as a potential credential exposure and handle it through a separate secret-safe removal/rotation procedure; Git history may retain any prior contents.

## Architecture and feature map

Existing architecture findings are documented in [`../business-audit/01-business-model.md`](../business-audit/01-business-model.md), [`../business-audit/03-journeys.md`](../business-audit/03-journeys.md), [`../business-audit/04-management-hierarchy.md`](../business-audit/04-management-hierarchy.md), [`../business-audit/05-logic-inventory.md`](../business-audit/05-logic-inventory.md), [`../business-audit/10-api-db-contract.md`](../business-audit/10-api-db-contract.md), and [`../business-audit/11-test-coverage.md`](../business-audit/11-test-coverage.md). They predate the cached Robbert branch and are not evidence that its changes work.

| Feature area | Main path | Dependencies | Current evidence/status |
|---|---|---|---|
| Customer portal and account | Vue `frontend/src/views/hotspot/*` → `routes/hotspotApi.js` → `controllers/hotspotController.js` | MySQL, session, MikroTik, FreeRADIUS | Implemented, end-to-end router behavior not verified. Offline expiry verifier passes. |
| ClickPesa checkout | Vue subscribe → `routes/clickpesa.js` → `controllers/clickpesaController.js` / webhook → `services/paymentFulfillment.js` | ClickPesa, MySQL, optional router | Implemented but schema/ledger mismatch remains in baseline; provider behavior not verified. |
| RADIUS auth/accounting | FreeRADIUS site and Perl module → `users`, `radius_usage_sessions` | MySQL, MikroTik NAS | Code present; Perl syntax passes; scratch DB accounting verifier could not connect in prior audit. |
| Reseller/vouchers/wallet | Vue reseller pages → reseller/hotspot routes/controllers | MySQL, payout service/provider | Partial; redemption transaction and commission consistency are unresolved. |
| Sponsor/campaign/rewards | Vue sponsor/bank pages → campaign APIs/controllers | MySQL, media storage | Partial; budget/reward atomicity and funding rules unresolved. |
| Router registration/provisioning | Admin/router pages → `routes/zeroTouch.js`, `routes/mikrotikSetup.js`, `utils/routerProvision.js` | RouterOS, HTTPS, MySQL, WireGuard host | Cached feature branch proposes significant changes; physical routers not available. |
| WireGuard | `utils/wireguard.js`, host watcher script | Host kernel, wg0 config, systemd, Docker mounts | Cached feature branch adds peer watcher/preflight; host integration not run. |
| Background jobs | `utils/expiryScheduler.js`, payment reconciler, withdrawal processor | MySQL, routers, ClickPesa/payout provider | Retry paths exist; production multi-instance behavior and external integrations unverified. |
| Deployment and backups | Compose, deployment scripts, `scripts/backup.sh` | Docker, DB, host networking/storage | Configuration review required; restore drill not performed. |

## Commit-by-commit integration decisions

| Commit | Proposed decision | Review and validation gate |
|---|---|---|
| `076648d` router identity/lifecycle | Integrate selectively, preserving `master_01` access revocation, environment validation and logger protections. | Review every new utility and route; run its Jest tests plus existing verifiers. Resolve overlapping `index.js`, `hotspotApi.js`, `zeroTouch.js`, `routerProvision.js`, `wireguard.js`. |
| `2281647` router discovery | Integrate after endpoint authorization, scan scope, credential probing and TLS behavior are checked. | Replace TLS verification bypass; constrain scan ranges and credentials; run detection tests. |
| `887aa4b` zero-touch approval | Integrate approval gate and fail-closed credential defaults, but repair secret transport before accepting as secure. | Secret remains represented in query parameters in bootstrap/heartbeat path; require body/header or short-lived one-time enrollment credential and avoid logging. Physical RouterOS certificate behavior remains unverified. |
| `9df3d83` optional hotspot sessions | Integrate only if `hotspot_sessions` is truly optional; required-schema failure must remain visible. | Inspect all admin query fallbacks and test both present and absent table cases. |
| `8d89f69` WireGuard watcher | Integrate only after host watcher preflight, peer preservation and recovery tests pass; do not execute the installer on production. | Inspect systemd unit privilege/scope, file ownership, compose bind paths and diff whitespace; validate in isolated host/VM first. |

## Baseline verification

- `npm test -- --runInBand`: **FAIL (no tests found)** on `master_01`; Jest checked 307 files and matched zero tests.
- `node scripts/verify-expiry.js`: **PASS 1–9**, in-memory DB and RouterOS stub only.
- `perl -c freeradius/perl/hotbando_auth.pl`: **syntax OK**.
- No frontend build, scratch DB test, ClickPesa sandbox, MikroTik, FreeRADIUS/NAS, WireGuard host, backup restore, or production test was performed during this assessment.

## Prioritized repair sequence

1. Integrate router identity/lifecycle changes and test without hardware assumptions.
2. Integrate zero-touch approval and remove query-string enrollment secrets; correct RouterOS API-SSL certificate validation.
3. Integrate optional-table resilience without masking required schema failures.
4. Integrate WireGuard peer-preservation watcher behind lab-only installation validation.
5. Fix critical database contract (`payment_ledger`/`payments`, `routers`/`mikrotiks`) with an additive idempotent migration and scratch DB verification.
6. Make every entitlement extension and voucher redemption atomic, and make reseller credit failures rollback or queue.
7. Address remaining owner checks, pricing/commission policy after explicit business decisions, campaign budget concurrency, and test coverage.
8. Audit deployment/backup and perform isolated restoration evidence before any production-readiness claim.

No production-readiness percentage is assigned until the critical workflows have evidence. External systems remain explicitly unverified.
