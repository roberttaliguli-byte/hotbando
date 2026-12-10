# `master_03` remaining blockers

## Production blockers

1. **Hub key mismatch:** host public-key fingerprint and configured app key fingerprint differed. Keep the existing host key; obtain its public key from the host and update/verify the deployment value through the owner’s normal deployment process.
2. **Network mismatch:** live `wg0` is `10.60.0.1/24`; app previously expected `10.7.0.1/16`. Code defaults are now aligned, but production environment overrides still need read-only comparison before release.
3. **Watcher missing:** the host had no HotBando watcher service/binary. It must be installed only after peer-preservation preflight and backups.
4. **Status handoff path is a directory:** code now supports `status.json` inside that directory. The watcher still must be installed/run and container read-only visibility verified.
5. **No peer inventory:** audit found zero kernel peers, zero peer config entries, and an empty managed directory. Do not associate an old peer/key/IP to a new router without authoritative identity evidence.
6. **Database state:** app-connected MySQL schema `hotbando` returned zero router rows at audit time. Confirm this is the expected data state before new registration; do not create/import records based on guesswork.
7. **No immutable deployed revision:** inspected container lacked a Git revision label and `.git`; deployed source identity remains unknown.
8. **Firewall reachability:** UFW had no observed UDP 51820 allow rule; cloud firewall and external reachability remain unverified. Do not open ports until all firewall layers and need are reviewed.
9. **MySQL migration:** duplicate preflight and migration are not run. Apply only after backup, zero duplicate results and disposable MySQL validation.
10. **Customer path:** no physical router, authenticated polling, recent handshake, unauthenticated Wi-Fi portal, RADIUS exchange or payment fulfillment was exercised.
11. **Router key-at-rest review:** the MySQL schema has router private-key and preshared-key columns. Their production encryption/access-control posture was not audited or changed in this mission; complete a focused key-at-rest review before broad customer onboarding.

## Operational stop condition

Do not enable automatic peer reconciliation or onboard a customer router until blockers 1–5 are resolved and a read-only host snapshot confirms the unchanged interface, key identity, peer inventory and status contract. A matching UI heartbeat alone is not enough.

## No production modifications

This source mission did not change production environment values, MySQL rows, host files, firewall rules, `wg0.conf`, keys, peers, services, routers, or deployment state.
