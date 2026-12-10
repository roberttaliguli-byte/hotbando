# MySQL compatibility and migration

## Runtime database

`config/database.js` uses the `mysql2` client. Compose config declares MySQL 8.0 and the `hotbando` database. PostgreSQL `RETURNING`, Supabase APIs/RLS, and PostgreSQL-only types are not part of this design.

## Tunnel address uniqueness

The allocator serializes address selection only within one Node.js process. That alone cannot prevent collisions across multiple workers or app instances. The fresh schema and migration now add a unique key over generated `wireguard_ip_unique = NULLIF(TRIM(wireguard_ip), '')`. Empty/whitespace legacy values become `NULL`, which permits multiple not-yet-assigned routers; duplicate non-empty addresses abort before the migration alters schema. Existing router rows are not rewritten.

The migration is idempotent for its expected generated-column/index definitions and refuses conflicting definitions. MySQL DDL may implicitly commit; this is not a transactional migration. Back up the database, run the duplicate preflight, then apply it in a maintenance window. If duplicate addresses exist, stop and resolve ownership from authoritative router/peer records—do not guess or bulk-renumber.

## Verification status

- Fresh schema and migration are statically checked by Jest.
- Runtime queries use MySQL-compatible SQL.
- This workspace has not applied the migration to production or run it against a production backup. No live MySQL integration result is claimed.
- Confirm the database is MySQL 8.0, the target table has `wireguard_ip`, duplicates are zero, and the resulting generated column and unique index exist before enabling multi-worker peer provisioning.

## Safe preflight queries (operator-run, read-only)

```sql
SELECT NULLIF(TRIM(wireguard_ip), '') AS allocated_ip, COUNT(*) AS rows_per_ip
FROM mikrotiks
WHERE NULLIF(TRIM(wireguard_ip), '') IS NOT NULL
GROUP BY allocated_ip
HAVING COUNT(*) > 1;

SELECT DATABASE() AS current_database, VERSION() AS mysql_version;
SHOW COLUMNS FROM mikrotiks LIKE 'wireguard_ip';
SHOW INDEX FROM mikrotiks WHERE Key_name = 'uq_mikrotiks_wireguard_ip';
```

The first query must return no rows. Do not paste connection strings or credentials into chat/logs.
