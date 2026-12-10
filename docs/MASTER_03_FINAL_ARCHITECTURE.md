# HotBando `master_03` — final architecture

## Decision

`master_03` remains the DigitalOcean production application: Node.js/Express, MySQL, Docker Compose, Nginx, Redis, FreeRADIUS, and the existing host WireGuard interface. PostgreSQL, Supabase, Render, and a temporary tunnel are not part of this architecture.

```mermaid
flowchart LR
  Admin[Admin dashboard] --> App[Express app in Docker]
  Client[Customer Wi-Fi client] --> Router[MikroTik HotSpot]
  Router -->|WireGuard UDP| WG[Existing DO wg0]
  Router -->|HTTPS polling and heartbeat| App
  App --> MySQL[(MySQL / InnoDB)]
  App --> Redis[(Redis)]
  App -->|public peer descriptor + apply marker| Watcher[Host peer watcher]
  Watcher -->|wg syncconf| WG
  App -->|read-only status handoff| WG
  Router -->|RADIUS| Radius[FreeRADIUS]
  Radius --> MySQL
  Client --> Portal[HotSpot captive portal]
  Portal --> App
  App --> Payments[Payment provider integration]
```

## Ownership boundaries

- MySQL is the application record of router identity, credentials and assigned tunnel address. A MySQL unique generated column/index now protects non-empty tunnel addresses after its migration is applied.
- The Ubuntu host owns the WireGuard private key, `wg0.conf`, kernel peer state, and firewall/routing. The app must not mount the private key or configuration.
- The app writes per-router public descriptors to the shared peer directory. The host watcher validates and applies them, and publishes public status JSON. The app now requires this status to verify the actual hub before allocation, peer changes, or reporting the server operational.
- RouterOS owns its local Wi-Fi, HotSpot and client-side WireGuard configuration. The app delivers configuration; only an actual router test can establish that it imports successfully and serves customer traffic.

## Production evidence and limitations

The read-only DigitalOcean audit found `wg0` at `10.60.0.1/24` on UDP 51820. The app’s old fallback was `10.7.0.0/16`, with a different configured server public-key fingerprint. No peers or descriptors were present; the HotBando watcher was not installed; the status bind source was a directory, not the expected file. The app-connected MySQL database contained zero `mikrotiks` rows at audit time. External UDP reachability and the exact deployed app revision were not established.

The implementation now defaults to `10.60.0.0/24`, server IP `10.60.0.1`, and `eth0`, but explicit environment values still take precedence and will be rejected when they disagree with fresh host status. Do not provision until the production environment, host status and migration have been verified. No production changes were made by this work.

## Current release state

This is source-level work only. It is not deployed, and this document does not establish a live peer, router handshake, captive portal session, RADIUS exchange or payment. See `MASTER_03_REMAINING_BLOCKERS.md` before any controlled test.
