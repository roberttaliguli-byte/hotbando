# HotBando master_03 — Production Configuration Contract

This file documents variable **names**, never production values. Obtain values from the authoritative host/secret manager and verify them without printing the secret. Do not use defaults as evidence that production is aligned.

## Required configuration

| Variable | Requirement | Safe validation |
|---|---|---|
| `DB_PASSWORD` | Non-placeholder application DB password | Name/status only; verify app DB identity separately |
| `DB_ROOT_PASSWORD` | Non-placeholder DB administration password | Keep out of command output and logs |
| `REDIS_PASSWORD` | Non-placeholder Redis password | Check Redis readiness without echoing it |
| `SESSION_SECRET` | Stable, non-placeholder, at least 32 characters | Must remain stable across restarts |
| `ENCRYPTION_KEY` | Stable; 64 hex characters or at least 32 characters, matching `utils/encryption.js` | Never rotate without a data-re-encryption plan |
| `ROUTER_REGISTRATION_SECRET` | Stable, non-placeholder, at least 32 characters | Never put it in provisioning logs or URLs shown to users |
| `RADIUS_SECRET` | Non-placeholder shared secret (at least 16 characters) | Same secret delivered to authorized NAS and FreeRADIUS through secret management |
| `WG_INTERFACE` | `wg0` for the audited host | Compare with host interface |
| `WG_NETWORK` | Must equal the actual host interface CIDR | Audited snapshot: `10.60.0.0/24`; recheck live |
| `WG_SERVER_IP` | Usable host address inside `WG_NETWORK` | Audited snapshot: `10.60.0.1`; recheck live |
| `WG_PORT` | Integer 1–65535 matching live `wg0` | Audited snapshot: `51820` |
| `WG_SERVER_PUBLIC_KEY` | Canonical 32-byte base64 public key from the existing host | Never generate a replacement; compare with status file |
| `SERVER_PUBLIC_HOST` or `SERVER_PUBLIC_IP` | Stable router-reachable endpoint | Verify DNS/route from outside the host |
| `CLICKPESA_CLIENT_ID`, `CLICKPESA_API_KEY`, `CLICKPESA_CHECKSUM_KEY` | Required for live ClickPesa mode | Validate presence only; use provider dashboard for test transaction |
| `CLICKPESA_WEBHOOK_SECRET` | Required if provider signature mode uses a separate webhook secret; checksum key is accepted by current handler | Verify exact signing contract; never print it |

`RADIUS_ENABLED` exists in application configuration. The repository Compose topology also starts FreeRADIUS and generated router configuration consumes `RADIUS_SECRET`; do not assume the flag alone disables the server-side requirement.

## Safe preflight

From the repository root, run:

```bash
node scripts/validate-production-config.js --env-file .env
```

The command reports variable names, `PASS`/`FAIL`, fixed failure reasons, and a total. It never prints values. It rejects placeholder/short secrets, malformed WireGuard public keys, and invalid subnet/server-address relationships. It does not prove a value matches the live host; host identity must still be checked using public status metadata.

## Network exposure contract

- App TCP 3000 is internal to the Compose network; the reverse proxy is the public HTTP(S) edge.
- FreeRADIUS UDP 1812/1813 binds to `WG_SERVER_IP`; router clients are limited to `WG_NETWORK`, with an internal Docker client only for the configured Docker network.
- No client definition may use `0.0.0.0/0`.
- Do not expose RADIUS on public interfaces. Validate Docker port bindings and DigitalOcean Cloud Firewall separately; UFW rules alone do not prove Docker port protection.
- WireGuard UDP 51820 must be tested from an independent network after both host and cloud firewall review.

## Known configuration gaps

- The checked-in `.env.example` is incomplete for the whole application.
- The preflight treats `CLICKPESA_TEST_MODE=true` as a non-live mode; this is a configuration validation rule, not proof ClickPesa test endpoints are reachable.
- `WG_SERVER_PUBLIC_KEY` validation checks canonical encoding/placeholder rejection. A live host-status identity comparison is still mandatory.
- Existing production environment snapshots conflict and are not current: do not copy any value from historical reports into production.
