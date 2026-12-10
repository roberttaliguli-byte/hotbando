# `master_03` compatibility matrix

| Development feature/system | Classification | Production-compatible implementation | Evidence / remaining requirement |
|---|---|---|---|
| Supabase data access | INCOMPATIBLE as a drop-in | MySQL `mysql2` adapter and InnoDB schema | Local application tests; production DB revision and migration state unknown |
| PostgreSQL-specific SQL/migrations | ADAPTABLE only after translation | MySQL syntax, indexes, generated columns, migrations | New migration has static regression tests; not executed against production MySQL |
| Render deployment | INCOMPATIBLE | Existing DigitalOcean Docker/Compose deployment | Compose source inspected; live image revision is unknown |
| Temporary WireGuard tunnel | INCOMPATIBLE | Existing DigitalOcean `wg0` | Host audit established interface; no HotBando peers/watcher were present |
| Stable router enrollment | DIRECTLY COMPATIBLE in design | Existing MySQL `mikrotiks` identity and approval workflow | Mock/API regression tests pass; no current live row was found during audit |
| Host-agent HTTP API | REQUIRES REIMPLEMENTATION | Local host watcher plus shared descriptors/status file | No production remote agent API required; watcher installation remains a blocker |
| Heartbeat tracking | DIRECTLY COMPATIBLE | Authenticated RouterOS heartbeat to Express, stored in MySQL | Automated tests cover code path; no live heartbeat evidence for the audited DB records |
| Fleet status | ADAPTABLE | MySQL status plus fresh WireGuard host handshake evidence | Now fails closed on missing/foreign/stale host identity; live dashboard not tested |
| RouterOS script delivery | DIRECTLY COMPATIBLE | Existing RouterOS polling and script generation | Source tests only; RB2011/RouterOS 7.19 validation remains required |
| HotSpot/captive portal | DIRECTLY COMPATIBLE in architecture | MikroTik HotSpot and portal routes/assets | No live unauthenticated client test |
| FreeRADIUS | DIRECTLY COMPATIBLE | Existing FreeRADIUS + MySQL integration | Unit/source tests only; no production RADIUS exchange captured |
| Payments/entitlements | ADAPTABLE | Existing provider integration and MySQL ledger/entitlement | Provider callback, settlement and usage enforcement not live-tested here |
| Background retries | ADAPTABLE | Existing app jobs and MySQL state | Must validate on production DB and after restart |
| Secrets/authentication | DIRECTLY COMPATIBLE in principle | Existing Express sessions, encryption and shared router token flows | No secrets copied; full production rotation/auth audit out of scope |

## Rule for porting

Only copy business behavior after mapping its data model, authorization, retry semantics, and external dependencies. Do not copy PostgreSQL/Supabase or Render infrastructure into the DigitalOcean release. Preserve established production router IDs and WireGuard server identity.
