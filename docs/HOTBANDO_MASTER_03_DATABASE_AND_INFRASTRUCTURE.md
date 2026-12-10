# HotBando master_03 database and infrastructure record

## Database

The branch uses MySQL, not PostgreSQL: `mysql2` is a dependency, `config/database.js` creates a MySQL pool, Compose declares MySQL 8, and FreeRADIUS uses MySQL SQL modules. `database/schema.sql` is fresh-install schema; `database/migrations/` contains dated/idempotence-aware migrations. A production database engine and applied migration inventory have not been verified.

`mikrotiks` stores router identity, status, management and WireGuard fields. `users` stores customer identity and entitlement. `radius_usage_sessions` supports event-ordered accounting; payment ledger/event tables support callback and reconciliation flows; Express sessions are stored in MySQL.

## Declared infrastructure

Compose config declares Node 18 app, MySQL 8, Redis 7, FreeRADIUS, Nginx and a MySQL backup job. App mounts a host WireGuard status file and public peer descriptor directory. It explicitly avoids mounting the server private key. FreeRADIUS exposes UDP 1812/1813. Compose publishes app port 3000 and Nginx 8080/8443; inspect actual firewall/TLS configuration before exposing it.

## Configuration inventory (names only)

`DB_*`, `SESSION_SECRET`, `REDIS_*`, `ROUTER_REGISTRATION_SECRET`, `RADIUS_SECRET`, `PUBLIC_BASE_URL`/`APP_URL`, `SERVER_PUBLIC_HOST`/`SERVER_PUBLIC_IP`, `WG_INTERFACE`, `WG_PORT`, `WG_NETWORK`, `WG_SERVER_IP`, `WG_SERVER_PUBLIC_KEY`, `WG_PEERS_DIR`, `WG_STATUS_FILE`, `WG_RESERVED_IPS`, and ClickPesa variables are referenced. `.env.example` is incomplete for full deployment. Do not infer production values from defaults.

## Migration / deployment blockers

1. Compare schema and all migrations against a sanitized production schema inventory before rollout.
2. Verify deployed commit and platform/database engine; a PostgreSQL claim conflicts with this MySQL code.
3. Verify stable session secret and all required secrets without printing them.
4. Verify host watcher ownership, paths, systemd state, and peer inventory read-only.
5. Verify Nginx/TLS, public UDP RADIUS reachability, and backup restore separately.

No database or infrastructure actions were performed for this audit.
