# MikroTik onboarding — `master_03`

## Important production state

This guide describes the repository flow; it does not certify the current deployment. The last read-only DigitalOcean audit found a `wg0` host at `10.60.0.1/24`, UDP 51820, but the app configuration did not match the host identity/network, the HotBando watcher was absent, and the app-connected MySQL database had zero router rows. Resolve the blockers in [MASTER_03_REMAINING_BLOCKERS.md](MASTER_03_REMAINING_BLOCKERS.md) before enrolling a customer router.

The latest code defaults to `10.60.0.0/24` and `10.60.0.1`. Production environment settings override defaults and must match fresh host status. A generated script, successful HTTPS fetch, or router heartbeat alone does not prove a WireGuard handshake or customer internet access.

## Enrollment flow in source

1. A technician uses the authorized zero-touch registration flow from the admin dashboard on a supported, internet-connected router.
2. The application verifies the router identity and stores/reuses its MySQL router row.
3. The record remains pending until owner approval. Approval publishes its WireGuard peer descriptor and apply marker to the host watcher.
4. The watcher must pass its peer-preservation preflight, then apply the descriptor to the existing host `wg0`.
5. The router’s later authenticated poll receives its provisioning configuration. On RouterOS 7.19, import success must be read from router logs and expected configuration state.
6. A dashboard online state requires a fresh per-router WireGuard handshake. A heartbeat only proves that the heartbeat endpoint received a request.
7. Test customer Wi-Fi from a separate unauthenticated device. Verify DHCP, redirect, portal, authentication/voucher or payment entitlement, RADIUS and internet access independently.

## Before using a router

- Verify the exact running app revision and MySQL schema/migrations.
- Verify `WG_INTERFACE`, `WG_NETWORK`, `WG_SERVER_IP`, `WG_PORT`, `WG_SERVER_PUBLIC_KEY`, endpoint DNS, descriptor mount, and status mount against the live host without displaying private keys.
- Confirm the MySQL duplicate-address query returns no rows and apply the reviewed uniqueness migration.
- Back up `wg0.conf`, descriptor/status paths and watcher units; run peer-preservation preflight before enabling apply triggers.
- Check RouterOS clock/NTP and certificate trust. Keep `check-certificate=yes`.
- Check the router’s board, RouterOS version and WAN route before selecting a generated configuration. The verified physical target in the test plan is RB2011UiAS-2HnD on RouterOS 7.19; other devices are not certified by that evidence.

## What not to infer

- A `200 OK` or downloaded script does not prove the script imported.
- A `last_seen` or heartbeat timestamp does not prove a WireGuard tunnel.
- A WireGuard handshake does not prove HotSpot, RADIUS, payment or customer browsing works.
- A HotSpot server row alone does not prove a client is bridged to the hotspot LAN or redirected.
- Do not manually delete an existing interface, peer, scheduler or firewall object just because its name is unfamiliar. Inspect first.

## Captive portal acceptance

Use a separate test client with no prior hotspot authorization. Connect to the intended SSID and verify, in order: client receives an address from the intended DHCP scope; DNS resolves; unauthenticated HTTP is redirected to the configured portal; portal assets load through the walled garden; voucher/ad/payment flow grants an entitlement; RADIUS accepts the session; traffic is allowed only according to that entitlement; accounting and dashboard session state agree. Repeat after router reboot and after WAN interruption. No such physical end-to-end result is claimed by this source change.
