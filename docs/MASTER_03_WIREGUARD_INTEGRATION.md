# Existing WireGuard integration

## Hub identity and address plan

Read-only host evidence: `wg0` is up, has `10.60.0.1/24`, listens on UDP 51820, and its public-key fingerprint differed from the app’s configured key fingerprint. The peer list and config peer sections were empty. The application had an old `10.7.0.0/16` default. Source defaults now use `10.60.0.0/24` and `10.60.0.1`; `WG_NETWORK`, `WG_SERVER_IP`, `WG_PORT`, and `WG_SERVER_PUBLIC_KEY` must be checked on the deployment before use.

The server public key is read from the public-only host status payload (or a public-key-only file for non-operational legacy use). The app never reads or generates the host private key. Before allocation or peer mutation, fresh status must match interface, address/subnet, port, and the app’s configured public key. Missing, malformed, stale, apply-blocked, or mismatched status is a hard failure.

## File handoff and peer lifecycle

1. Registration creates a stable MySQL router row and an individual router keypair/address.
2. Owner approval moves the row to `configuring`, publishes its descriptor and apply marker.
3. Host watcher preflights proposed config against existing peers, writes a backup, applies with `wg syncconf`, rolls back config if sync fails, and publishes status.
4. Router polls and imports its RouterOS configuration; its heartbeat and a recent WireGuard handshake remain distinct status signals.
5. Revocation removes the approved peer descriptor and requests a host apply.

The host watcher code supports public status and rollback. It was absent on the audited production host. Installing it is a separately controlled operational task after migration/address/key review.

## Status directory correction

The Compose bind path `/etc/wireguard/.wg-status-result` was a directory, while the old app expected a regular file. The code and watcher now agree on `status.json` inside a directory and still support an existing file. The code does not delete or replace host data.

## Safety and limitations

- Existing `wg0.conf`, key, and router peers must be backed up and inspected before watcher installation.
- The MySQL unique IP migration must run only after duplicates are checked.
- Public UDP 51820 reachability through Ubuntu firewall, cloud firewall, NAT, and external network is unresolved.
- No actual peer or physical MikroTik handshake was present in the audited snapshot.
- No key, network, firewall, peer, host service, or live interface was changed here.
