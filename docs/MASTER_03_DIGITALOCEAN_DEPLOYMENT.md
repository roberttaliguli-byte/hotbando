# DigitalOcean deployment contract

## Required production topology

Keep the existing Ubuntu host, Docker Compose stack and MySQL database. The app container must not own WireGuard privileged state. Compose mounts only the public peer descriptor directory read/write and the host status handoff read-only. It must not mount `/etc/wireguard/wg0.conf`, server keys, or private key material.

## Environment values to verify on the server

Use the existing deployment’s values, not examples copied from Render:

- `WG_INTERFACE=wg0`
- `WG_NETWORK=10.60.0.0/24`
- `WG_SERVER_IP=10.60.0.1`
- `WG_PORT=51820` (must match `wg show wg0 listen-port`)
- `WG_SERVER_PUBLIC_KEY` (must match the public key reported by live `wg0`; never use a private key)
- `WG_PEERS_DIR` mounted to host `/etc/wireguard/hotbando-peers`
- `WG_STATUS_FILE` mounted from `/etc/wireguard/.wg-status-result`
- `SERVER_PUBLIC_HOST` must resolve to the endpoint routers can reach

The code defaults now align with the audited interface. Explicit environment overrides take precedence and are rejected if they disagree with a fresh host report. The host audit found an application/live public-key mismatch; its raw key is intentionally not recorded here.

## Status bind source

The host bind source was observed as a directory. Both app and watcher now support the directory layout by reading/writing `status.json` within it, while preserving compatibility with the old regular-file layout. The installer must still be reviewed and run by the host operator; it was not run by this change. Verify container UID/GID can write peer descriptors and host watcher can read them.

## Deployment identity

The inspected container had no Git revision labels and no `/app/.git`; its exact source commit could not be established. Add immutable build metadata in a future release pipeline and verify it through an authenticated application diagnostic before declaring a deployed revision.

## No deployment performed

No Compose command, host install, service restart, environment update, firewall change, database migration, peer operation, or Render deployment was run in this engineering work.
