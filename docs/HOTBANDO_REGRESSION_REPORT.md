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
