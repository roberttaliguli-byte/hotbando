# HotBando master_03 — WireGuard and FreeRADIUS Reconciliation

## Source architecture

The application stores router credentials/metadata in MySQL and writes peer descriptors plus an apply marker to the shared host directory. `scripts/hotbando-wg-apply` is the privileged host boundary; it validates peer preservation and updates `wg0`. The host watcher writes public status JSON for the app. The app must not read or generate the WireGuard server private key. FreeRADIUS is currently modeled as a Docker service connected to MySQL and reachable by routers over the WireGuard network.

## Network and identity

| Setting | Source contract | Last host snapshot | Status |
|---|---|---|---|
| Interface | `WG_INTERFACE=wg0` | `wg0` UP | Historical match; recheck live |
| Network | `WG_NETWORK` shared by app/allocator/FreeRADIUS | `10.60.0.0/24` | Source default aligned; production env not current-verified |
| Server address | `WG_SERVER_IP` in the network | `10.60.0.1/24` | Historical match; recheck live |
| Listen port | `WG_PORT` | UDP 51820 | Historical match; external access unverified |
| Server public key | Valid configured key, equal to host status | Audit documents report conflicting fingerprints | **Unresolved; do not provision** |
| Peer application | Descriptor → apply marker → watcher → `wg syncconf` | Watcher/unit absent in last snapshot | **Blocked** |
| Status handoff | app reads file or directory/status.json | Empty directory, no current JSON reported | **Blocked** |
| Router status | Fresh per-router handshake required | No peers/handshakes reported | **Blocked** |

Source `ensureServerKeys()` now validates canonical nonzero 32-byte public-key encoding and rejects placeholders. This prevents malformed text from entering generated RouterOS configuration; it does not establish that the configured key is the live server's key.

## FreeRADIUS

Local source now:

- derives the router client CIDR from the same `WG_NETWORK` as the app;
- has no wildcard `0.0.0.0/0` client;
- binds Docker Compose UDP 1812/1813 to `WG_SERVER_IP` instead of all host interfaces;
- uses the shared canonical MySQL RADIUS views.

Historical production evidence says host `freeradius.service` was active on UDP 1812/1813 with only localhost client definitions, while the Docker FreeRADIUS service was not running. Starting the repository service without planning a handoff would conflict with the host service. **Do not stop the host service or start the Docker service until ownership, config, backup and rollback are approved.**

No production MikroTik RADIUS packet, authentication, accounting, NAS mapping, or subscriber session was tested. Database view presence in a disposable test does not establish RADIUS runtime correctness. The selected deployment must validate the FreeRADIUS SQL module and Perl DBI/MySQL dependencies, post-auth entitlement query, accounting start/interim/stop, NAS identity matching, secret delivery and fail-closed behavior.

## Firewall and routes

Historical UFW evidence reports default-deny incoming/routed behavior, public TCP rules, and no UDP 51820/1812/1813 allow rules. DigitalOcean Cloud Firewall attachment and external UDP reachability were not confirmed. The repository Compose source now limits app exposure and binds RADIUS to the WireGuard address, but this does not modify or prove host/cloud firewall behavior. Verify Docker chains separately because published ports may bypass UFW filtering.

## Safe migration order

1. Obtain a fresh read-only inventory and verify actual host public-key identity from public metadata only.
2. Verify an encrypted, restorable `wg0.conf` backup and all existing peers/AllowedIPs. Preserve interface and private key.
3. Verify app/DB/container source revision and effective non-secret settings; compare public key via fingerprints without revealing it.
4. Prepare/validate the status file and peer-directory paths, watcher install, unit files, ownership and preflight in a maintenance plan. Do not install or enable automatically.
5. Resolve FreeRADIUS ownership conflict and validate its cloned config before service handoff.
6. Review host firewall and DO Cloud Firewall changes; preserve SSH, allow only required traffic, test independently.
7. Apply only after separate change authorization, then provision one isolated test router and verify handshake, RADIUS and status.

Rollback must preserve original `wg0.conf`, keys, peer inventory, service configs, firewall snapshot and DB backup. Never roll back by regenerating the hub key or deleting unrelated peers.
