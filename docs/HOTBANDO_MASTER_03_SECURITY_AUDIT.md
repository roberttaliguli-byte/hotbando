# HotBando master_03 security audit

Severity reflects source evidence on `master_02` at `ade187e`; it is not a penetration test.

## Findings

### HIGH — public debug endpoints exposed data and write capability (fixed in master_03)

`master_02:index.js:477-481,508-518` mounted unauthenticated `/debug-register` and `/debug-stanslaus`. The first inserted customer records and returned error stack/details (`master_02:utils/debugRegister.js:5-49`); the second queried a hard-coded phone and returned PII plus a prefix of a stored password hash (`master_02:utils/checkStanslausEndpoint.js:4-36`). Both were outside admin authentication. The mounts and helpers have been removed, with a regression test. Existing records were not queried or changed.

### HIGH — process handlers suppress selected uncaught RouterOS failures (unresolved)

At `master_02:index.js:1-29`, `uncaughtException` and `unhandledRejection` return early for broad message/errno matches such as `Timed out` and `UNKNOWNREPLY`. This can keep a process alive after an error that may have left an operation partially completed. Prefer handling expected failures at the operation boundary and reserving process-level handlers for controlled shutdown/alerting. Do not change this without tracing callers and tests.

### HIGH — shared provisioning secret is embedded in poll URLs (unresolved)

`master_02:utils/routerProvision.js:333,427,456` generates registration, polling and heartbeat URLs with a shared secret query parameter. Even if application request logs redact it, reverse proxies, access logs, router script storage, and URL-bearing diagnostics need review. Moving the secret to request bodies requires RouterOS script compatibility and physical validation.

### HIGH — default development session secret fallback (unresolved/config dependent)

`master_02:index.js:112-115` generates a random secret at process startup when `SESSION_SECRET` is missing. This invalidates sessions after restart and can vary across instances. `master_02:config/middleware.js:27-30` contains a hard-coded fallback, but repository search found no import of that legacy middleware from `index.js`; its runtime relevance is unconfirmed. Production must use one persistent high-entropy secret. Runtime deployment values were not inspected.

### HIGH — WireGuard client private keys are stored in the app database (unresolved)

`master_02:database/schema.sql:177-180` stores router private and preshared keys as text fields. The app database and its backups therefore contain VPN client secrets. The host server private key is intentionally kept outside the app container, but that does not protect router private keys at rest. Encrypt at rest with a stable key-management process and define rotation/backup access before production certification. Do not rewrite existing records without a migration plan.

### MEDIUM — in-memory rate limits are per process (unresolved)

`master_02:middleware/security.js:91-150` keeps counters in a local `Map`; multiple processes do not share limits. Use a shared store or document single-process constraints.

### MEDIUM — settings and credentials cross service boundaries

Router and RADIUS credentials are stored in MySQL and generated into router configuration. Protect backups, SQL exports, logs, generated scripts and container files; source-only redaction tests cannot prove production handling. `master_02:controllers/clickpesaController.js:8-15` also uses `Math.random()` for references and voucher characters; collision resistance and unpredictability should be replaced with crypto-backed generation in a scoped follow-up.

## Existing controls observed

- Admin routers apply session authentication and role checks.
- Zero-touch shared-secret compare uses `safeSecretEqual` and rejects missing configuration.
- Router provisioning source and tests require HTTPS fetches with certificate verification for bootstrap and polling scripts; an earlier `docs/SECURITY_IMPROVEMENT_PLAN.md` statement about current HTTP fallback is stale for these generated paths.
- Request IDs and query redaction helpers are present.
- Host WireGuard private key is intended to remain outside the app container.
- Payment fulfillment has a transactional service and reconciliation path.

## Verification limits

No production environment, provider account, database contents, packet capture or physical router was inspected. The unresolved findings block a “production-ready” certification.
