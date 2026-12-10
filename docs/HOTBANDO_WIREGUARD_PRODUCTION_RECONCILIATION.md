# Existing DigitalOcean WireGuard reconciliation plan

## Verified snapshot

The host audit observed `wg0` UP at `10.60.0.1/24`, UDP listen port 51820, and no configured/kernel peers. The app expected `10.7.0.1` in `10.7.0.0/16`; its configured server public key did not match the host public-key fingerprint. The managed descriptor directory was empty. The app’s status bind source was a directory, and the deployed image revision was not identifiable. The app-connected MySQL database was `hotbando` and returned zero router rows. UFW/cloud/external UDP reachability was not fully established.

## Ordered plan — do not skip gates

1. **Read-only identity capture:** on the DigitalOcean host, capture `wg show wg0` public fields, `ip -brief address show wg0`, port, peer public keys/AllowedIPs, `wg0.conf` permissions/hash, watcher units, routes and firewall state. Never print private keys.
2. **Database source check:** verify MySQL host/schema, `mikrotiks` row count, assigned IP duplicates, and schema revision using the app’s actual DB configuration. Do not create a guessed router row.
3. **Deployment environment alignment:** set `WG_INTERFACE`, `WG_NETWORK=10.60.0.0/24`, `WG_SERVER_IP=10.60.0.1`, `WG_PORT=51820`, and the actual host public key only after owner verification. Keep `SERVER_PUBLIC_HOST` as the stable router-reachable endpoint. Do not change host key.
4. **Schema gate:** back up MySQL, run duplicate query, test the migration on a backup/clone, then apply its generated normalized unique column/index only if there are no conflicts.
5. **Peer-preservation gate:** back up `wg0.conf`, peer directory, status path and systemd units. Run watcher `--preflight` in read-only mode. Stop if it proposes losing or changing any peer.
6. **Watcher/status setup:** reconcile the directory status mount to `status.json` without deleting the existing directory. Install source-matched watcher only after backups and passing preflight. Never run `wg-quick down/up` or replace host keys/config.
7. **Firewall verification:** inspect UFW, nftables/iptables, DigitalOcean Cloud Firewall and external UDP 51820 reachability separately. Add no rule until each layer is understood and owner-approved.
8. **Controlled test router:** use an isolated authorized router, verify generated script on RouterOS 7.19, observe descriptor, host status, server peer/AllowedIPs and actual handshake. Test its Wi-Fi portal with an unauthenticated client, RADIUS and payment sandbox separately.
9. **Rollback:** disable HotBando watcher triggers first if safe; restore only the backed-up agent/watcher files and unit definitions; do not overwrite or remove `wg0.conf` or peers unless the backup comparison explicitly authorizes it. Restore the exact environment revision and database index only via reviewed rollback.

## Decision

The design can be reconciled without replacing the existing WireGuard server. It is **not ready to provision** until the key/network environment, watcher, status, MySQL state, and firewall blockers above are independently verified. No step in this document has been executed on production.
