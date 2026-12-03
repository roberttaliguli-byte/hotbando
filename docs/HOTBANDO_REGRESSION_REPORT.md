# HotBando Regression Report

**Date:** 2026-12-03 (client time)

## This pass

- `npx jest tests/hotspotDeviceStatus.test.js --runInBand` — passed, 1 suite / 3 tests.
- `npm run build` in `frontend/` — passed (`vite v5.4.21`, 174 modules transformed).
- `npm test -- --runInBand` — passed: 19 suites passed, 151 tests passed, 1 skipped, 0 failed. Run with the user's previously granted local-process permission.
- `git diff --check` — passed before report creation; rerun after this documentation update.

## Verification boundaries

The controller test mocks RouterOS. Passing tests do not prove the endpoint can reach a deployed router or that a session has internet access. No production deployment or live network/hardware verification was performed.

See [VERIFICATION_REPORT.md](VERIFICATION_REPORT.md) for the preceding full-suite and source-level verification baseline.
