# `master_03` test report

## Scope

Tests run locally against the isolated `master_03` checkout. No production host, database, Render service, router or payment provider was changed or used for acceptance.

## Focused test results

After the WireGuard identity, status-path, allocation and peer-apply confirmation changes, the focused command covered nine suites: host status validation, handshake-based fleet state, migration contract, allocation, Compose mounts, watcher units, owner approval, provisioning polling, and endpoint-port reporting. Result: **9 suites passed; 74 tests passed; 0 failed; 0 skipped**.

The new status tests cover valid/fresh identity; interface, subnet, port and public-key mismatch; stale or blocked status; directory-to-`status.json` resolution; malformed/missing files. The migration test checks the MySQL migration contract statically; it is not a MySQL server execution.

## Full regression suite

Final result on this change set: **38 suites passed, 1 suite skipped; 286 tests passed, 3 tests skipped; 0 failed**. This includes the repository’s existing mocked/API and script regression tests. The suite does not exercise production MySQL, DigitalOcean firewall, live host watcher service, physical RouterOS, FreeRADIUS network packets, or payment-provider production callbacks.

Sandbox-only test execution can fail with `listen EPERM` because Supertest starts a local listener. The focused suite was rerun with the required local listener permission. This is an environment restriction, not an application test failure.

The earlier `master_03` baseline before this patch passed 35 suites and 265 tests, with 1 suite and 3 tests skipped. The final counts above are the applicable result for this diff.

## Frontend build and syntax

`npm run build --prefix frontend` completed successfully with Vite 5.4.21 (174 modules transformed). Changed backend/test JavaScript passed `node --check`; changed shell scripts passed `bash -n`; `git diff --check` passed.

## Checks still required before release

- JavaScript syntax and shell syntax checks on changed files.
- `git diff --check` and final diff review.
- MySQL 8 integration run for the migration, including duplicate refusal and blank-IP compatibility.
- Application build/start against a disposable MySQL Compose stack.
- Physical RB2011 RouterOS 7.19 and customer captive portal test.
- Live DigitalOcean firewall, watcher and handshake verification.
