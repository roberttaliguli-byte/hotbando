# `master_03` engineering changelog

## Production compatibility hardening

- Aligned default WireGuard network and server IP with the audited existing DigitalOcean `wg0` (`10.60.0.0/24`, `10.60.0.1`) and uplink default `eth0`; explicit deployment settings continue to override and are validated.
- Removed application access to a host server private-key file. The host private key remains on the DigitalOcean host.
- Added public host-status validation for interface name, running state, address/subnet, listen port, base64 public key, expected key match, freshness, and apply-blocked state.
- Made missing or invalid host status operationally offline and fail-closed; a config file alone no longer proves a running server.
- Added support for the observed status bind-source directory layout (`status.json`) while retaining regular-file compatibility.
- Extended the watcher’s public JSON status with interface identity and safe apply-error code, and made `wg syncconf` failure visible with a configuration backup/rollback attempt.
- Added MySQL uniqueness for normalized non-empty router tunnel IPs; blank legacy values remain unallocated and duplicate real assignments abort migration without data rewriting.
- Added regression tests for status identity, stale/mismatch cases, host status directory, allocation defaults, provisioning path identity, Compose contract, and migration structure.

## Not changed

No production host, application settings, MySQL database, firewall, router, peer, key, service, Render project, or deployment was modified. `master_02` was not modified. No `pure_hotbando` files were copied into this repository.
