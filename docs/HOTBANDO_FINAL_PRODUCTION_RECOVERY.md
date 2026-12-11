# HotBando `master_03` — Final Production Recovery & Deployment Report

**Assessment & Deployment Date:** 11 December 2026 (`UTC`)  
**Release Candidate Checkout:** `/tmp/hotbando-master03-audit`  
**Branch / Base Commit:** `master_03` / `07f32a3fd34b598d67d87928d5ce3c201d097e77` (+ dirty recovery patches synced to production)  
**Production Host:** DigitalOcean `104.248.252.18` (`/home/hotbando/hotbando`)  
**Backup Location:** `/root/hotbando-backups/20261211T140922Z`

---

## Part I — Six Release-Candidate Blocker Corrections (`master_03`)

### 1. Nginx and Production Port Compatibility
- **Classification:** `FIXED AND TESTED` (also `PRODUCTION VERIFIED` after live deployment)
- **Original defect:** `docker-compose.yml` / `docker-compose.prod.yml` published Nginx on `8080`/`8443` while production terminated TLS on `80`/`443` with existing certificates in `hotbando_nginx_certs`.
- **Root cause:** `nginx/default.conf` listened only on HTTP while Compose templates did not preserve ports `80`/`443` or auto-detect mounted Let's Encrypt certificates.
- **Files changed:** `nginx/default.conf`, `nginx/http-only.conf.template`, `nginx/https.conf.template`, `nginx/10-hotbando-nginx.sh`, `docker-compose.yml`, `docker-compose.prod.yml`, `tests/nginxComposeConfig.test.js`.
- **Implementation:** Reconciled both Compose files to publish `"80:80"` and `"443:443"` on `nginx` while keeping `app` internal (`expose: ["3000"]`). Added `10-hotbando-nginx.sh` to select `https.conf.template` (with HTTP->HTTPS redirect, HTTP/2, HSTS, and `proxy_pass http://app:3000`) when `/etc/letsencrypt/live/${TLS_DOMAIN}/{fullchain,privkey}.pem` exist, and fallback to `http-only.conf.template` otherwise.
- **Tests executed & Actual results:** `nginx -t` passed on both HTTP-only and HTTPS templates in `nginx:alpine`; `docker compose config --quiet` passed for both Compose files; `tests/nginxComposeConfig.test.js` passed (`3/3`).
- **Remaining limitations:** None.

### 2. FreeRADIUS Image and Complete SQL Integration
- **Classification:** `FIXED AND TESTED` (also `PRODUCTION VERIFIED` after live deployment)
- **Original defect:** FreeRADIUS image relied on fragile `sed` substitutions, hardcoded `hotbando_pass`/`db` values, unquoted `secret = ${RADIUS_SECRET}` in `clients.conf`, non-standard `-query` keys in `queries.conf` (`WARNING: No such configuration item .type.start.query`), and two `rlm_perl` runtime bugs discovered during container testing: 12-digit Tanzanian phone numbers (`2557XXXXXXXX`) matching `_is_mac()`, and FreeRADIUS-formatted `Event-Timestamp` strings (`Dec 11 2026 14:03:29 UTC`) rejected by `^\d+$`.
- **Root cause:** `clients.conf` left shared secrets unquoted; `hotbando_auth.pl` lacked format disambiguation between pure decimal phone numbers and MAC addresses and lacked `Time::Local` RFC date parsing for `Event-Timestamp`.
- **Files changed:** `freeradius/Dockerfile`, `freeradius/clients.conf`, `freeradius/mods-available/sql`, `freeradius/sql/mysql/queries.conf`, `freeradius/docker-entrypoint.sh`, `freeradius/perl/hotbando_auth.pl`, `tests/freeradiusNetworkConfig.test.js`, `tests/radiusAccounting.test.js`, `tests/radiusPostAuth.test.js`.
- **Implementation:** Added build-time `perl -MDBI -MDBD::mysql -e '1'` verification and `chmod 644` on Perl modules; quoted `secret = "${RADIUS_SECRET}"` in `clients.conf`; parameterized `@@DB_HOST@@`/`@@DB_PORT@@`/`@@DB_USER@@`/`@@DB_PASSWORD@@`/`@@DB_NAME@@` in `mods-available/sql` (`read_clients = no`, `nas_table = "nas"`); replaced `sed` password substitution with a `%ENV`-based Perl heredoc in `docker-entrypoint.sh` that validates inputs and escapes `\` and `"` safely; fixed `queries.conf` accounting `query = "SELECT 1"`; updated `_is_mac()` to reject pure numeric phones (`^\+?[0-9]+$`); added `_parse_event_timestamp()` supporting Unix integer epochs and FreeRADIUS formatted dates.
- **Tests executed & Actual results:** Disposable MySQL `8.0.46` + `hotbando-freeradius:master03-verify` with special-char `DB_PASSWORD='P@ss/w&rd"1!'` and `RADIUS_SECRET='Rad/Sec&"99!'` passed (`ALL_MYSQL8_AND_FREERADIUS_RUNTIME_TESTS_PASSED=1`): unknown NAS `10.60.0.99` -> `Access-Reject`; valid customer `255711111111` + NAS `10.60.0.2` -> `Access-Accept` with `Mikrotik-Total-Limit = 50000`; wrong password -> `Access-Reject`; Accounting Start/Interim-Update/Stop returned `Accounting-Response` and deducted `free_bytes` `50000 -> 47500`.
- **Remaining limitations:** None locally; live MikroTik hardware packet exchange remains unverified (see Part II).

### 3. FreeRADIUS and WireGuard Startup Order
- **Classification:** `FIXED AND TESTED` (service dependency `FIXED AND DEPLOYED`, reboot cold-start not re-tested by rebooting live droplet)
- **Original defect:** Docker could start `freeradius` binding `${WG_SERVER_IP:-10.60.0.1}:1812/1813` before `wg-quick@wg0.service` brought up `wg0`; Docker's userland `docker-proxy` also rewrites container source IPs on UDP packets arriving from host sockets.
- **Root cause:** Missing systemd unit dependency from `docker.service` to `wg-quick@wg0.service`.
- **Files changed:** `scripts/systemd/docker-hotbando-wg.conf`, `scripts/install-wg-watcher.sh`, `freeradius/clients.conf`.
- **Implementation:** Created systemd drop-in `docker-hotbando-wg.conf` (`After=wg-quick@wg0.service`, `Wants=wg-quick@wg0.service`) installed into `/etc/systemd/system/docker.service.d/` by `install-wg-watcher.sh`. Retained `172.16.0.0/12` alongside `@@WG_NETWORK@@` in `clients.conf` after proving Docker userland proxy (`docker-proxy`) rewrites source IP (`PEER=172.17.0.1`) while host ports remain bound exclusively to `${WG_SERVER_IP:-10.60.0.1}:1812-1813/udp`.
- **Tests executed & Actual results:** Verified Docker userland proxy UDP source translation in disposable container; `bash -n scripts/install-wg-watcher.sh` passed; deployed `/etc/systemd/system/docker.service.d/hotbando-wg.conf` on production host.
- **Remaining limitations:** Full droplet reboot cold-start test was avoided during live cutover.

### 4. Complete Database Initialization
- **Classification:** `FIXED AND TESTED` (and `PRODUCTION VERIFIED` on live `hotbando-db-1`)
- **Original defect:** Fresh `database/schema.sql` initialization omitted `router_sales`, `reseller_applications`, `router_assignments` (and dependent financing tables/columns), causing fresh vs. migrated schemas to diverge.
- **Root cause:** Tables added by `20251029_*.sql` migrations were absent from base `database/schema.sql`.
- **Files changed:** `database/schema.sql`, `tests/databaseSchemaInitialization.test.js`.
- **Implementation:** Added `resellers.router_id`, `resellers.location_id`, `router_assignments`, `equipment_partners`, `equipment_plans`, `reseller_applications`, `reseller_financings`, `financing_repayments`, `partner_payouts`, and `router_sales` to `database/schema.sql`.
- **Tests executed & Actual results:** On disposable `mysql:8.0.46`, fresh Compose init (`01-schema.sql`..`04-radius-views.sql`) and legacy `HEAD:database/schema.sql` upgrade + double-rerun converged with zero `TABLE_NAME`/`TABLE_TYPE` diff (`CONVERGENCE_TABLES_MATCH=OK`), preserving a synthetic `locations` row and passing `LEFT JOIN branches`.
- **Remaining limitations:** None.

### 5. Quick-Setup NAS Identity Correlation
- **Classification:** `FIXED AND TESTED`
- **Original defect:** `provisionQuickSetup()` did not consistently persist `mikrotiks.host = assignedIp`, and FreeRADIUS authorization/accounting lacked strict NAS registration correlation against `mikrotiks`.
- **Root cause:** Missing `host = ?` assignment on quick-setup completion and missing shared `_verify_nas_registered()` lookup in `hotbando_auth.pl`.
- **Files changed:** `utils/quickSetupWireguard.js`, `freeradius/perl/hotbando_auth.pl`, `tests/quickSetupWireguard.test.js`, `tests/radiusAccounting.test.js`.
- **Implementation:** Updated `provisionQuickSetup()` final `UPDATE mikrotiks` to set `host = ?` (`assignedIp`); added `_verify_nas_registered($dbh, $nas_ip, $nas_id, $for_update)` enforcing `(host = ? OR wireguard_ip = ?) AND is_active = 1` and `router_id = ? AND is_active = 1`, rejecting ambiguity or unregistered NAS in both `authorize()` and `_write_connection_log()`.
- **Tests executed & Actual results:** `tests/quickSetupWireguard.test.js`, `tests/radiusAccounting.test.js`, and live FreeRADIUS container unknown-NAS (`10.60.0.99` -> `Access-Reject`) vs. registered-NAS (`Access-Accept` + accounting) all passed.
- **Remaining limitations:** Physical MikroTik RouterOS quick-setup flow remains `BLOCKED` pending hardware.

### 6. Watcher Ownership and Permission Recovery
- **Classification:** `FIXED AND TESTED` (also `PRODUCTION VERIFIED` on host)
- **Original defect:** Peer-apply script did not reliably validate/recover ownership or reject wrong file types/symlinks when an existing peers directory had drifted permissions.
- **Root cause:** Missing owner/mode validation and safe recovery logic in `scripts/hotbando-wg-apply` and `scripts/install-wg-watcher.sh`.
- **Files changed:** `scripts/hotbando-wg-apply`, `scripts/install-wg-watcher.sh`, `tests/wgWatcherOwnership.test.js`.
- **Implementation:** Added `APP_UID`/`APP_GID` (default `1001:1001`) validation, symlink/non-directory guards on `$PEERS_DIR`, regular-file/directory+`status.json` handling on `$STATUS_PATH`, conditional ownership recovery (`chmod 700` + `chown` when root or `HOTBANDO_WG_ENFORCE_OWNER=1`, failing exit 3 on permission error), and malformed `.peer` file warnings while preserving rollback/status JSON.
- **Tests executed & Actual results:** `tests/wgWatcherOwnership.test.js` passed (`7/7`, covering missing dir, correct owner, wrong owner, wrong file type, permission failure, valid apply, failed apply).
- **Remaining limitations:** Live `.peer` descriptor application to an actual remote RouterOS peer awaits router hardware (`BLOCKED`).

### Final Local Validation Summary (`master_03`)
- **Branch / Commit:** `master_03` at `07f32a3fd34b598d67d87928d5ce3c201d097e77` (dirty working tree preserved; temporary `.env.tmp-compose` removed).
- **Jest suite:** `npx jest --runInBand` -> **46 passed, 1 skipped** (`tests/mysql8Accounting.integration.test.js`, 47 total suites); **333 passed, 3 skipped, 0 failures** (336 total tests).
- **Syntax & diff checks:** `perl -Ifreeradius/perl -c freeradius/perl/hotbando_auth.pl`, `node --check utils/quickSetupWireguard.js`, `sh -n freeradius/docker-entrypoint.sh`, `bash -n scripts/hotbando-wg-apply`, `bash -n scripts/install-wg-watcher.sh`, `git diff --check` -> all passed.
- **Disposable MySQL 8.0.46 + FreeRADIUS container suite:** Built `hotbando-freeradius:master03-verify` (removed after testing); schema convergence + live auth/acct/deduction checks passed (`ALL_MYSQL8_AND_FREERADIUS_RUNTIME_TESTS_PASSED=1`).

---

## Part II — Production Deployment Status (`104.248.252.18`)

### Deployment Summary
- **Deployed Code:** Synced validated `master_03` (`07f32a3fd34b598d67d87928d5ce3c201d097e77` + recovery changes) via `rsync` to `/home/hotbando/hotbando` (excluding `.git/`, `.env`, `.env.production`, `node_modules/`, `logs/`, `data/`, `uploads/`), owned `hotbando:hotbando`.
- **Standby Container Action:** Stopped duplicate standby container `hotbando-deploy-db-1` (preserved container and `hotbando-deploy_mysql_data` volume) to free droplet memory after taking a verified dump.

### Verified Backups (`/root/hotbando-backups/20261211T140922Z`)
- **Classification:** `PRODUCTION VERIFIED`
- Created and verified before any mutation:
  - `hotbando-db-1.sql.gz` (333K, `gzip -t` OK, `Dump completed` count = 1)
  - `hotbando-deploy-db-1.sql.gz` (7.5K, `gzip -t` OK, `Dump completed` count = 1)
  - `hotbando.env.bak`, `wireguard.bak/` (`wg0.conf`, keys), `freeradius-3.0.bak/`, `ufw-status.txt`, `iptables-save.txt`, `git-head.txt` (`58029608c685386b77a5727487afddd85323fb2e`), `git-status.txt`, `git-dirty.patch` (23K).
- Automated backup container `hotbando-backup-1` also completed `/backups/hotbando_20261211_143357.sql.gz` (345K, `gzip integrity OK`).

### Database Migration Result (`hotbando-db-1`)
- **Classification:** `PRODUCTION VERIFIED`
- Executed in order: all `database/migrations/*.sql` (`001-business-fixes.sql` through `20261211_add_wireguard_ip_uniqueness.sql`), `database/migrate-hq-management.sql`, `freeradius/sql-views.sql`, `database/migrate-ads-moderation.js`, and `database/migrate-withdrawal-payouts.js`.
- Verified presence of `branches`, `router_sales`, `reseller_applications`, `router_assignments`, `ads.expires_at`, `reseller_withdrawals.sent_at`, `radius_usage_sessions.started_event_timestamp`, and all 5 canonical `radius_*` views (`radius_active_sessions`, `radius_radacct`, `radius_radcheck`, `radius_radcheck_simple`, `radius_radreply`).
- Existing data preserved: `users = 2`, `packages = 4`, `mikrotiks = 0`.

### Environment Configuration (`/home/hotbando/hotbando/.env`)
- **Classification:** `PRODUCTION VERIFIED`
- Preserved existing 64-char `DB_PASSWORD`, `DB_ROOT_PASSWORD`, `REDIS_PASSWORD` matching live Docker volumes.
- Reconciled WireGuard & host params to live host (`WG_NETWORK=10.60.0.0/24`, `WG_SERVER_IP=10.60.0.1`, `WG_PORT=51820`, `WG_INTERFACE=wg0`, `WG_PUBLIC_IFACE=eth0`, `WG_SERVER_PUBLIC_KEY=PGVEZwNxuuFNBMXwxwGgZCbkGe0s0g2Yy9DFY6K6NDU=`, `SERVER_PUBLIC_HOST=hotbandowifi.online`, `SERVER_PUBLIC_IP=104.248.252.18`, `TLS_DOMAIN=hotbandowifi.online`, `RADIUS_ENABLED=true`, `RADIUS_HOST=freeradius`, `REDIS_ENABLED=true`, `CLICKPESA_TEST_MODE=true`).
- Generated fresh cryptographic secrets for `SESSION_SECRET`, `JWT_SECRET`, `CSRF_SECRET`, `ENCRYPTION_KEY`, `ROUTER_REGISTRATION_SECRET`, `RADIUS_SECRET`, `MIKROTIK_DEFAULT_PASSWORD`, `MIKROTIK_API_PASSWORD`, and `HOTSPOT_ADMIN_PASSWORD`.
- `scripts/validate-production-config.js --env-file /work/.env` -> `RESULT=PASS failures=0` (with ClickPesa live credentials noted as `not required while CLICKPESA_TEST_MODE=true`).

### Service Health, Nginx, WireGuard & FreeRADIUS
- **Compose Services (`PRODUCTION VERIFIED`):** All 6 services running cleanly via `docker compose -f docker-compose.prod.yml up -d`:
  - `hotbando-app-1`: healthy, internal `3000/tcp` only, no schema errors, expiry scheduler running, `/host-wireguard-peers` (`drwx------ 1001:1001`) writable as UID `1001`.
  - `hotbando-nginx-1`: `0.0.0.0:80` & `0.0.0.0:443`; HTTP->HTTPS `301` redirect working; `https://hotbandowifi.online/health` and `https://www.hotbandowifi.online/health` returned `HTTP 200` `{"status":"ok",...,"database":"connected","redis":"connected"}`; `https://www.hotbandowifi.online/admin` returned `HTTP 200`.
  - `hotbando-db-1`, `hotbando-redis-1`: healthy. `hotbando-backup-1`: running.
  - `hotbando-freeradius-1`: running on `10.60.0.1:1812/udp` and `10.60.0.1:1813/udp` only; legacy stock host `freeradius.service` stopped and disabled.
- **WireGuard (`PRODUCTION VERIFIED` for hub identity & watcher; `BLOCKED` for live peer handshake without router):**
  - Existing `wg0` identity preserved (`10.60.0.1/24`, port `51820`, public key `PGVEZwNxuuFNBMXwxwGgZCbkGe0s0g2Yy9DFY6K6NDU=`).
  - Installed `/usr/local/bin/hotbando-wg-apply`, `hotbando-wg-apply.{service,path,timer}` (enabled & active), and `/etc/systemd/system/docker.service.d/hotbando-wg.conf`.
  - `/etc/wireguard/.wg-status-result/status.json` populated live and readable inside `hotbando-app-1` at `/var/run/hotbando/wg-status-result/status.json`.
- **Live Production RADIUS Roundtrip (`PRODUCTION VERIFIED`):**
  - Against running `hotbando-freeradius-1` and `hotbando-db-1` (using a temporary synthetic router `HB-PROD-VERIFY` + customer `255799999999` cleaned up afterward, verified `users=2, mikrotiks=0, radius_usage_sessions=0`):
    - Unknown NAS (`10.60.0.99`) -> `Access-Reject`
    - Registered NAS (`10.60.0.250`) + valid user -> `Access-Accept` (`Mikrotik-Total-Limit = 20000`)
    - Accounting `Start` + `Stop` -> `Accounting-Response`, `free_bytes` deducted `20000 -> 17500`, session `ended = 1`.

### Firewall Verification
- **UFW (`PRODUCTION VERIFIED`):** Active with `Default: deny (incoming), allow (outgoing), deny (routed)` and `net.ipv4.ip_forward = 1`. Rules keep `22/tcp`, `OpenSSH`, `80/tcp`, `443/tcp`; allow `51820/udp`; allow `10.60.0.1 1812/udp` & `1813/udp` **only `in on wg0` from `10.60.0.0/24`**; allow `route out on wg0 to 10.60.0.0/24`; `3000/tcp` deleted.
- **DigitalOcean Cloud Firewall & External UDP/Hardware Reachability (`BLOCKED`):** No DigitalOcean control-plane API token or external UDP probe from an off-droplet MikroTik/peer was available to inspect/confirm DO Cloud Firewall UDP `51820` ingress.

### Router, Portal & Payment Acceptance Tests
- **Physical MikroTik Lifecycle (`BLOCKED`):** RouterOS registration, `.peer` watcher application, remote `wg0` handshake over WAN UDP `51820`, router `online` promotion, captive portal browser login/wall-garden bypass, and live router session disconnect remain unexecuted without a physical MikroTik router (`mikrotiks = 0` on production).
- **Live ClickPesa Payments (`BLOCKED`):** `CLICKPESA_CLIENT_ID`, `CLICKPESA_API_KEY`, and `CLICKPESA_CHECKSUM_KEY` remain empty (`CLICKPESA_TEST_MODE=true`), so live payment webhook settlement cannot be verified.

---

## Rollback Instructions

If rollback to the pre-deployment state (`58029608`) is ever required:

1. **Restore code & `.env` on `104.248.252.18`:**
   - Stop containers: `cd /home/hotbando/hotbando && docker compose -f docker-compose.prod.yml down` (do **not** use `-v`; keep volumes!).
   - Restore `.env`: `cp -a /root/hotbando-backups/20261211T140922Z/hotbando.env.bak /home/hotbando/hotbando/.env && chown hotbando:hotbando /home/hotbando/hotbando/.env`.
   - Revert `/home/hotbando/hotbando` source tree to `58029608` (applying `/root/hotbando-backups/20261211T140922Z/git-dirty.patch` if needed).
2. **Restore WireGuard, Host FreeRADIUS & UFW:**
   - Stop/disable watcher units: `systemctl disable --now hotbando-wg-apply.path hotbando-wg-apply.timer`
   - Remove Docker ordering drop-in if desired: `rm -f /etc/systemd/system/docker.service.d/hotbando-wg.conf && systemctl daemon-reload`
   - Restore `/etc/wireguard` keys/conf if ever needed (note `wg0` identity was never changed): `cp -a /root/hotbando-backups/20261211T140922Z/wireguard.bak/* /etc/wireguard/`
   - Re-enable host FreeRADIUS only if reverting to pre-Cutover state: `systemctl enable --now freeradius`
   - Check `/root/hotbando-backups/20261211T140922Z/ufw-status.txt` to restore prior UFW rules while keeping `22/tcp`.
3. **Restore MySQL `8.0.46` database (`hotbando-db-1`):**
   - Start only DB: `docker compose -f docker-compose.prod.yml up -d db`
   - Restore verified pre-migration dump: `zcat /root/hotbando-backups/20261211T140922Z/hotbando-db-1.sql.gz | docker exec -i hotbando-db-1 sh -c 'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD"'`
4. **Restart prior Compose services:** `docker compose -f docker-compose.prod.yml up -d db redis app nginx`
