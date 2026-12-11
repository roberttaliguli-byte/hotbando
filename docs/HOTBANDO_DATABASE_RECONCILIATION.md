# HotBando master_03 — Database Reconciliation

## Canonical initialization order

The current source Compose initialization sequence is:

1. `database/schema.sql`
2. `database/migrations/001-business-fixes.sql` (idempotent business columns/indexes, including ads moderation/expiry and payout fields)
3. `database/migrate-hq-management.sql` (creates HQ/branch objects used by the application)
4. `freeradius/sql-views.sql` (canonical five-view mapping)

`database/radius-freeradius-config.sql` is a symlink to the canonical RADIUS SQL file. `database/migrate-radius.js` now reads the same file and uses replacement rather than dropping views first. The IP uniqueness migration normalizes MySQL 8.0.46 generated-expression metadata before comparing an existing column. Fresh `schema.sql` now contains `ad_categories`, moderation/expiry columns, and payout fields used by current controllers/services. Payout status retains `paid` alongside the worker states. The old incompatible payments-ledger migration now validates the app's canonical `payments` table instead of silently no-oping.

## Local MySQL 8.0.46 verification

Validation used disposable `mysql:8.0.46`, `--network none`, tmpfs-only storage, synthetic test data and no production connection:

| Scenario | Result |
|---|---|
| Fresh schema → business migration → HQ migration → RADIUS views | PASS; `branches`, five views and required business fields present |
| Upgrade from original checked-in `HEAD:database/schema.sql` with synthetic existing-data sentinel | PASS on MySQL 8.0.46; ordered migrations rerun preserved the row and the `Location.getAllWithStats` query succeeded |
| All `database/migrations/*.sql` in lexical order, twice | PASS |
| WireGuard generated column/index | PASS and repeatable |
| RADIUS views applied twice and queried | PASS |
| `Location.getAllWithStats` query shape | PASS |
| `ads.expires_at` and reseller payout fields/status | PASS; `requested_at`, `sent_at`, fee/reference fields and `paid` retained |
| Canonical payments-table migration guard | PASS; alternate schema fails clearly instead of being silently ignored |

The disposable container was removed after validation. The database static tests supplement, but do not replace, these MySQL checks.

## Production status

The last supplied read-only production DB inspection reported MySQL `8.0.46`, `mikrotiks` row count 0, and missing `branches` plus all five RADIUS views. The mission's historical audit also observed missing `ads.expires_at` and `reseller_withdrawals.sent_at` in that snapshot. No current production query was possible in this run.

The Compose init directory is only run for a new empty MySQL data directory. Adding these mounts does **not** update an existing production volume. Production must use a reviewed, ordered upgrade on a verified backup clone, followed by an approved maintenance execution. No production migration was executed.

## Required existing-volume upgrade procedure

1. Identify the app's actual DB container, database name and image revision without printing credentials or customer data.
2. Take a consistent encrypted backup and restore it into a separate MySQL 8.0.46 instance.
3. Run the exact ordered migrations and canonical view SQL against the clone; record schema object names and row counts only.
4. Run application queries and RADIUS view/auth/accounting tests against the clone.
5. Review migration DDL and backup restoration/rollback procedure. MySQL DDL is not generally transactional; rollback means restoring a separately verified backup, not assuming `ROLLBACK` undoes DDL.
6. Only after a separate authorized production change window, snapshot the live DB and apply migrations one at a time with stop-on-error checks.
7. Verify required objects and representative queries before app/RADIUS use.

**Status:** local fresh/upgrade proof passed; production schema remains **BLOCKED / not verified**.
