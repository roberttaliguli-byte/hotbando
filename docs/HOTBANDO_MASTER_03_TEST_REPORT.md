# HotBando master_03 test report

## Scope and baseline

Test target: source branch `master_03` based on `master_02` SHA `ade187e803802e3978780e1d68b3f8c3a43f8474`. The only product-code change removes unauthenticated debug routes and unused handlers. A regression test asserts those route mounts remain absent.

## Results

Commands run on the isolated audit copy:

- `npm test -- --runInBand`: **35 suites passed, 1 suite skipped; 265 tests passed, 3 skipped, 0 failed**. The skipped MySQL integration suite is explicitly gated by `HB_MYSQL8_INTEGRATION=1`; the preflight cross-check also has a conditional skip.
- `npm test -- --runInBand tests/noPublicDebugEndpoints.test.js tests/mikrotikWriteTimeout.test.js`: **2 suites passed, 16 tests passed, 0 failed**.
- `npm run build` in `frontend/`: passed (Vite 5.4.21, 174 modules transformed).
- `node --check` for `index.js`, the new debug-route regression test, and the relevant router provisioning modules: passed.
- `perl -I freeradius/perl -c freeradius/perl/HotBandoAccounting.pm` and `... hotbando_auth.pl`: passed.
- `git diff --check`: rerun after the final documentation update before commit.

The full Jest run needed permission for local HTTP listeners and Perl subprocesses; the sandbox-only initial run failed with `EPERM`, and was not counted as application test failures. An intermediate full run exposed an existing real-time timeout test race; the test now uses fake timers and the final full suite passed. Source-only/mock tests do not certify live ClickPesa, RADIUS, MikroTik or WireGuard behavior.

## Live-system checks

Not performed: no production deployment, router changes, host changes, database mutation, provider API call, or live-network test was authorized. The MySQL 8 integration suite was not enabled; no MySQL server or disposable schema was available/used.
