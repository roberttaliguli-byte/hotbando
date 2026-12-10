# HotBando master_03 architecture

## Verified baseline

- Repository: `roberttaliguli-byte/hotbando` (`origin` in the operator checkout).
- Source branch: `master_02`; source commit: `ade187e803802e3978780e1d68b3f8c3a43f8474`.
- Target branch: `master_03`, initially at the same commit. This is a source-code map, not a live production inspection.

## Runtime topology described by source/configuration

```text
Captive clients / admin browser
  -> Nginx (HTTP listeners from nginx config)
  -> Node 18 / Express 4 app (index.js, port 3000)
      -> MySQL 8 (mysql2; application and session tables)
      -> Redis (optional application support; Compose uses it)
      -> ClickPesa API/webhooks
      -> RouterOS API or outbound collector WebSocket
      -> host-managed WireGuard through shared peer descriptors/status file
      -> expiry, payment-reconciliation, withdrawal and router-status jobs
  -> Vue 3/Vite SPA (built into frontend/dist)

MikroTik -> FreeRADIUS UDP 1812/1813 -> MySQL
```

Compose files declare app, MySQL, Redis, FreeRADIUS, Nginx, and MySQL backup containers. The app container publishes peer descriptors and reads aggregate host status; it is not configured to own the WireGuard private key. Actual deployment location, firewall, DNS, TLS termination, service health, and current router fleet are not observable from this repository.

## Code boundaries

| Concern | Source of behavior |
|---|---|
| HTTP startup, middleware and route mounts | `index.js` |
| Sessions and MySQL pool | `index.js`, `config/database.js`, `config/middleware.js` |
| Browser UI | `frontend/src`; production build is `frontend/dist` |
| Router registration/provisioning | `routes/zeroTouch.js`, `utils/routerProvision.js`, `routes/routerRoutes.js`, `controllers/adminController.js` |
| WireGuard peer descriptor and allocation | `utils/wireguard.js`, `utils/wireguardAllocation.js`, host watcher under `scripts/` |
| Captive portal/account login | `routes/hotspotApi.js`, `controllers/hotspotController.js`, RouterOS script generation |
| Payments and entitlement | `routes/clickpesa.js`, `controllers/clickpesaWebhookController.js`, `services/paymentFulfillment.js`, `services/paymentReconciler.js` |
| RADIUS | `freeradius/sites-available/hotbando`, `freeradius/perl/hotbando_auth.pl`, SQL query/config files |
| Database | `database/schema.sql`, `database/migrations/`, MySQL adapter in `config/database.js` |

## Trust boundaries

Browser sessions are cookie-backed, router requests authenticate with `ROUTER_REGISTRATION_SECRET`, ClickPesa callbacks use webhook verification logic, and MikroTik-to-RADIUS uses a shared RADIUS secret. These are separate credentials and paths. Source presence does not verify deployed environment values or successful network exchange.

## Important configuration discrepancy

`package.json`, `mysql2`, `config/database.js`, both Compose files, and FreeRADIUS SQL configuration describe MySQL 8. Any handover claiming PostgreSQL describes a different runtime than this branch. Confirm the production database and deployed commit before applying schema or migration instructions.
