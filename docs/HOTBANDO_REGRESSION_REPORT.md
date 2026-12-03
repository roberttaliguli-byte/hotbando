# HotBando Regression Report

**Date:** 2026-12-03 (client time)
**Branch:** `codex/core-integrity-followup-20261203`

## Verification

- `npm test -- --runInBand` — passed: 24 suites, 195 tests passed, 1 skipped, 0 failed.
- Focused HBC regression set — passed: 6 suites, 45 tests.
- `npm run build` in `frontend/` — passed (`vite v5.4.21`, 174 modules transformed).
- Perl syntax checks for `freeradius/perl/hotbando_auth.pl` and `HotBandoAccounting.pm` — passed.
- JavaScript syntax checks for the changed JavaScript files — passed.
- `git diff --check` — passed.

The Jest suite was run with the user's previously granted local-process permission.

## Verification boundaries

RouterOS behavior is mocked in Jest. The local MySQL socket was unavailable, and `freeradius`/`radclient` are not installed in this workspace. Live database, FreeRADIUS, physical-router, and deployed-user verification therefore remain outstanding. No production deployment or live network/hardware verification was performed.

See [PHYSICAL_ROUTER_TEST_PLAN.md](PHYSICAL_ROUTER_TEST_PLAN.md) for the router acceptance steps.

## Independent follow-up verification — 2026-12-03

On review branch `codex/independent-core-integrity-review-20261203` at the current working tree:

- `npm test -- --runInBand` — passed: 29 suites, 222 tests passed, 1 skipped, 0 failed (final run, including setup-wizard regression).
- Follow-up targeted regressions for logout identity, router targeting, delayed payment fulfillment, router provisioning, setup wizard verification, portal identity, disconnect, RADIUS authorization/accounting, and RouterOS timeout were included in the full suite; focused runs passed after correcting issues they exposed.
- `npm run build` in `frontend/` — passed (`vite v5.4.21`, 174 modules transformed).
- `PERL5LIB=freeradius/perl perl -c freeradius/perl/hotbando_auth.pl` — passed.
- `PERL5LIB=freeradius/perl perl -c freeradius/perl/HotBandoAccounting.pm` — passed.
- `node --check` for all changed JavaScript modules and `git diff --check` — passed.

The Jest run used the previously authorized local process and HTTP test-server permissions. RouterOS behavior remains mocked. The database migration was not applied; this environment has no available MySQL service. No FreeRADIUS daemon/radclient or physical RouterOS device was available, and no live payment callback or internet traffic test was performed.
