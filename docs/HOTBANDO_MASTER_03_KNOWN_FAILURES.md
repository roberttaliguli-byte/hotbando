# HotBando master_03 known failures and open risks

## Confirmed by source audit

- MySQL implementation conflicts with any PostgreSQL deployment description until production is independently reconciled.
- Debug routes exposed unprotected account data/write behavior in the source branch; removed in master_03.
- Process-level exception handlers suppress selected RouterOS errors rather than consistently surfacing operation-specific failures.
- Zero-touch shared credential appears in generated URLs, increasing exposure to URL logs and script storage.
- Session secret has an unstable random fallback in the primary app and a hard-coded fallback in legacy middleware.
- Rate limiting is process-local.
- Existing monitoring paths observe separate signals (heartbeat, database status, WireGuard state); they do not by themselves prove customer internet service.

## Not established

- Which commit is live on any production platform.
- Production DB engine/schema/migration state and credential configuration.
- Current WireGuard host, listener, peer inventory, endpoint reachability, or handshake state.
- Whether payment callbacks are accepted by the live provider and only fulfill once under concurrent retries.
- Whether FreeRADIUS authenticates/accounting packets on the live deployment.
- Whether a factory-reset router receives a valid complete setup and captive portal.
- Whether all generated RouterOS scripts parse and apply on each supported RouterOS/hardware version.

## Required before production sign-off

Resolve HIGH findings in the security audit, run migration and deployment preflight, and execute isolated physical-router, RADIUS, payment-provider, and client captive-portal tests. A successful build or HTTP health check is insufficient.
