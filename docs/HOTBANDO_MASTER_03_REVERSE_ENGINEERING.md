# HotBando master_03 reverse-engineering record

## Baseline record

| Item | Verified value |
|---|---|
| Repository | `roberttaliguli-byte/hotbando` |
| Starting branch | `master_02` |
| Starting/target initial SHA | `ade187e803802e3978780e1d68b3f8c3a43f8474` |
| Target branch | `master_03` (already existed remotely at the same SHA; no branch overwrite needed) |
| Operator checkout | clean `master_02`, per supplied `git status` |
| Tags | none shown in the supplied `git tag -l` output |
| Local audit copy | isolated under `/tmp`; operator checkout untouched |

## Entrypoints and services

- `index.js` loads environment configuration, creates Express and the HTTP/WebSocket collector server, attaches Helmet, body parsing, MySQL-backed sessions, rate limiting, CSRF, route mounts, health/SPA handlers, and periodic expiry/router monitoring.
- `collector/server.js` is a separately packaged Node collector; it establishes outbound WebSocket connectivity back to the app.
- The Vue 3/Vite frontend is built from `frontend/` and served from `frontend/dist`.
- `freeradius/` contains a separate FreeRADIUS image/config and Perl authorization/accounting module.
- Compose files declare MySQL 8, Redis 7, app, FreeRADIUS, Nginx, and backup services. Compose is deployment configuration, not proof those services are deployed.

## Persistence and schemas

`config/database.js` uses `mysql2`; `database/schema.sql` is the fresh-install schema and `database/migrations/` contains incremental changes. `mikrotiks` holds identity, status, credentials and WireGuard fields; `users` holds hotspot entitlement; payments and RADIUS accounting have their own tables. Fresh schema, migration history and an existing operator database must be checked for parity before rollout. The source does not establish which migrations ran in production.

## Configuration contract (names only)

Relevant names found in source/docs include `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `SESSION_SECRET`, `REDIS_*`, `ROUTER_REGISTRATION_SECRET`, `RADIUS_SECRET`, `SERVER_PUBLIC_HOST`/`SERVER_PUBLIC_IP`, `WG_INTERFACE`, `WG_PORT`, `WG_NETWORK`, `WG_SERVER_IP`, `WG_SERVER_PUBLIC_KEY`, `WG_PEERS_DIR`, `WG_STATUS_FILE`, `PUBLIC_BASE_URL`/`APP_URL`, and ClickPesa variables. `.env.example` is ClickPesa-focused and is not a complete production environment inventory. Never copy values into documentation.

## Execution evidence boundary

The maps in `HOTBANDO_MASTER_03_EXECUTION_FLOWS.md` are source-level traces. The repository snapshot cannot establish live DigitalOcean resources, provider credentials, running versions, firewall reachability, an active WireGuard handshake, payment-provider acceptance, RADIUS packet exchange, or captive-client internet access.
