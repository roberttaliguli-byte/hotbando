/**
 * Router Zero-Touch Provisioning
 *
 * Two-phase flow so a layman just plugs in the router and the OWNER controls
 * when it goes live:
 *
 *   PHASE 1 — REGISTER (router phones home):
 *     Router boots, runs an owner-issued one-time bootstrap script. Server
 *     creates the router as PENDING (no WG peer yet, no full config) and
 *     returns a small wait script. The router polls POST /provision.
 *
 *   PHASE 2 — PROVISION (automatic after owner-issued enrollment):
 *     The app adds the WG peer only after the owner-issued, serial-bound
 *     enrollment credential is consumed. A later authenticated poll downloads
 *     the full script; a verified handshake and heartbeat mark it online.
 *
 * After WG is up the server manages the router over the tunnel
 * (host = assigned WG IP), so it can be configured from anywhere in Tanzania,
 * not just from the LAN it sits on.
 */

const crypto = require('crypto');
const db = require('../config/database');
const wireguardService = require('./wireguard');
const logger = require('./logger');
const { encrypt, decrypt } = require('./encryption');
const { resolveRouterIdentity, normalizeRouterId, routerIdFromSerial } = require('./routerIdentity');
const { getPublicBaseUrl } = require('./publicBaseUrl');
const { withConsumedSession, hashToken } = require('../services/routerProvisioningSessions');
const { createCredentialSet, insertCredentialSet } = require('../services/routerCredentials');
// Public UDP endpoint for WireGuard/RADIUS (distinct from portal HTTP host when split).
const SERVER_PUBLIC_HOST = process.env.SERVER_PUBLIC_HOST || process.env.SERVER_PUBLIC_IP || 'hotbandowifi.online';
const SERVER_PUBLIC_IS_IP = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(SERVER_PUBLIC_HOST);

function resolvePublicBaseUrl() {
    return getPublicBaseUrl();
}

const PUBLIC_BASE_URL = resolvePublicBaseUrl();
const PUBLIC_HOSTNAME = new URL(PUBLIC_BASE_URL).hostname;
const RADIUS_SECRET = process.env.RADIUS_SECRET || '';
// No hardcoded fallbacks. When these are unset the generated script simply does
// not create the corresponding credentials (fail closed — never a weak default).
const MIKROTIK_API_PASSWORD = process.env.MIKROTIK_API_PASSWORD || '';
const HOTSPOT_ADMIN_PASSWORD = process.env.HOTSPOT_ADMIN_PASSWORD || '';
// RouterOS /radius expects an IP address, so prefer the numeric public IP.
const RADIUS_HOST = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(process.env.SERVER_PUBLIC_IP || '')
    ? process.env.SERVER_PUBLIC_IP
    : SERVER_PUBLIC_HOST;
const DEFAULT_SSID = process.env.DEFAULT_SSID || 'HotBando-Free-WiFi';
const HOTSPOT_IP = process.env.HOTSPOT_IP || '10.5.50.1';
const HOTSPOT_NET = process.env.HOTSPOT_SUBNET || '10.5.50.0/24';
const HOTSPOT_DNS = process.env.HOTSPOT_DNS || '8.8.8.8';

const HOTSPOT_DNS_UDP_REDIRECT_MATCH = Object.freeze({
    comment: 'HotBando dns',
    chain: 'dstnat',
    protocol: 'udp',
    'dst-port': '53',
    'in-interface': 'bridge-hotbando',
    action: 'redirect',
    'to-ports': '53',
    dynamic: 'no',
    invalid: 'no'
});

function isHotspotDnsUdpRedirectReady(rule) {
    const matchesRule = Object.entries(HOTSPOT_DNS_UDP_REDIRECT_MATCH).every(([key, expected]) =>
        String(rule?.[key] ?? '').toLowerCase() === expected.toLowerCase()
    );
    return matchesRule && String(rule?.disabled ?? '').toLowerCase() === 'no';
}

function routerOsWhere(properties) {
    const flags = new Set(['disabled', 'dynamic', 'invalid']);
    return Object.entries(properties).map(([key, value]) => `${key}=${flags.has(key) ? value : `"${value}"`}`).join(' and ');
}

function sanitize(value) {
    const raw = String(value ?? '');
    if (/[\u0000-\u001f\u007f]/.test(raw)) {
        throw new Error('RouterOS string values must not contain control characters');
    }
    return raw
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\$/g, '\\$');
}

/**
 * Normalise a subnet ("10.5.50.0", "10.5.50.0/24") to CIDR form.
 * HOTSPOT_SUBNET is commonly set without a prefix in .env.
 */
function normalizeCidr(value, fallback = '10.5.50.0/24') {
    const raw = String(value || '').trim();
    if (!raw) return fallback;
    return raw.includes('/') ? raw : `${raw}/24`;
}

/**
 * Resolve (and create if needed) the router record by serial number.
 * Returns { router, created }
 */
async function resolveRouter({ serial, identity, model, firmware, publicIp, routerId, locationId }, executor = db) {
    if (!serial || !String(serial).trim()) {
        if (!routerId) throw new Error('A verified router serial number is required for registration');
        const existing = await resolveRouterIdentity({ routerId }, executor);
        if (!existing.router) {
            throw new Error('A verified router serial number is required to create a router record');
        }
        return { router: existing.router, created: false };
    }
    // Check BOTH identifiers independently before any write. If they point at
    // different router records, resolveRouterIdentity throws a conflict and no
    // INSERT/UPDATE is attempted. Existing records are reused unchanged.
    const resolved = await resolveRouterIdentity({ routerId, serial }, executor);
    let router = resolved.router;
    let created = false;

    if (!router) {
        // New records always use the stable physical serial identity. A
        // caller-supplied ID can resolve an existing legacy row above, but it
        // can never create a random-ID-only router record.
        normalizeRouterId(routerId);
        const id = routerIdFromSerial(serial);
        const name = identity || `HotBando ${id}`;
        const routerApiUser = MIKROTIK_API_PASSWORD ? 'hotbando-api' : 'admin';
        const routerApiPassword = MIKROTIK_API_PASSWORD || '';
        const [result] = await executor.execute(
            `INSERT INTO mikrotiks
                (router_id, router_name, host, port, \`user\`, password, ssid, status, setup_status, setup_step,
                 serial_number, model, firmware_version, location_id)
             VALUES (?, ?, '', 8728, ?, ?, ?, 'offline', 'pending', 1, ?, ?, ?, ?)`,
            [id, name, routerApiUser, encrypt(routerApiPassword), DEFAULT_SSID, serial || null, model || null, firmware || null, locationId || null]
        );
        const [rows] = await executor.execute('SELECT * FROM mikrotiks WHERE id = ?', [result.insertId]);
        router = rows[0] || null;
        created = true;
    }

    return { router, created };
}

/**
 * PHASE 1 — Register a router as PENDING.
 * Assigns WG IP + keys (reserved for later), returns a light "wait & poll"
 * RouterOS script. Does NOT add the WG peer to the server yet.
 */
async function registerRouter(payload = {}) {
    const { serial, identity, model, firmware, publicIp, routerId, locationId, ssid } = payload;

    if (!serial || !String(serial).trim()) {
        throw new Error('A verified physical serial_number is required');
    }
    if (!payload.provisioningSecret) throw new Error('A one-time owner-issued provisioning credential is required');

    return withConsumedSession({
        secret: payload.provisioningSecret,
        sessionId: payload.sessionId,
        serialNumber: serial,
        routerId: payload.routerId || null
    }, async ({ connection, session }) => {
        const intendedRouterId = session.target_router_id || routerId || null;
        const { router, created } = await resolveRouter({
            serial, identity, model, firmware, publicIp, routerId: intendedRouterId, locationId
        }, connection);
        if (!router) throw new Error('Router identity could not be resolved');
        if (router.setup_status && !['pending', 'failed'].includes(router.setup_status)) {
            throw new Error('This router is already enrolled; use credential rotation instead');
        }

        const existingCredentials = await connection.execute(
            'SELECT router_id, revoked_at FROM router_credentials WHERE router_id = ?', [router.router_id]
        );
        if (existingCredentials[0]?.[0] && !existingCredentials[0][0].revoked_at) {
            throw new Error('This router already has active credentials; use credential rotation instead');
        }

        const keypair = router.wireguard_public_key && router.wireguard_private_key
            ? { publicKey: router.wireguard_public_key, privateKey: decrypt(router.wireguard_private_key) }
            : wireguardService.generateKeyPair();
        const presharedKey = router.wireguard_preshared_key
            ? decrypt(router.wireguard_preshared_key) : wireguardService.generatePresharedKey();
        const assignedIp = router.wireguard_ip || await wireguardService.getNextAvailableIp();
        const credentials = createCredentialSet();
        await connection.execute(
            `UPDATE mikrotiks SET wireguard_ip = ?, wireguard_public_key = ?, wireguard_private_key = ?,
                wireguard_preshared_key = ?, wireguard_configured = 0, host = '', status = 'offline',
                setup_status = 'pending', setup_step = 1, setup_completed_at = NULL,
                ssid = COALESCE(?, ssid), serial_number = ?, model = COALESCE(?, model),
                firmware_version = COALESCE(?, firmware_version), last_seen = NOW()
             WHERE router_id = ?`,
            [assignedIp, keypair.publicKey, encrypt(keypair.privateKey), encrypt(presharedKey), ssid || null, serial,
                model || null, firmware || null, router.router_id]
        );
        if (existingCredentials[0]?.[0]) {
            await connection.execute(
                `UPDATE router_credentials SET heartbeat_token_hash = ?, poll_token_hash = ?, management_token_hash = ?,
                    heartbeat_token_encrypted = ?, poll_token_encrypted = ?, management_token_encrypted = ?,
                    config_mac_key_encrypted = ?, pending_heartbeat_token_hash = NULL, pending_heartbeat_token_encrypted = NULL,
                    pending_poll_token_hash = NULL, pending_poll_token_encrypted = NULL,
                    pending_management_token_hash = NULL, pending_management_token_encrypted = NULL,
                    pending_config_mac_key_encrypted = NULL,
                    pending_expires_at = NULL, revoked_at = NULL, generation = generation + 1, rotated_at = NOW()
                 WHERE router_id = ?`,
                [hashToken(credentials.heartbeatToken), hashToken(credentials.pollToken), hashToken(credentials.managementToken),
                    encrypt(credentials.heartbeatToken), encrypt(credentials.pollToken), encrypt(credentials.managementToken),
                    encrypt(credentials.configMacKey), router.router_id]
            );
        } else {
            await insertCredentialSet(connection, router.router_id, credentials);
        }
        const [rows] = await connection.execute('SELECT * FROM mikrotiks WHERE router_id = ?', [router.router_id]);
        const current = rows[0];
        const waitScript = generateWaitScript({
            routerID: current.router_id,
            routerName: current.router_name || current.router_id,
            assignedIp: current.wireguard_ip,
            credentials
        });
        return {
            router: current,
            assignedIp: current.wireguard_ip,
            serverPublicIp: SERVER_PUBLIC_HOST,
            wgPort: wireguardService.listenPort,
            wgNetwork: wireguardService.networkCidr,
            ssid: ssid || current.ssid || DEFAULT_SSID,
            script: waitScript,
            pending: true,
            created
        };
    });
}

/**
 * PHASE 2 — Start or retry approved automatic provisioning for a PENDING router.
 * The peer is applied before the router becomes CONFIGURING; retries reuse the
 * same persisted identity and are safe for repeated authenticated polls.
 */
async function connectRouter(routerID, payload = {}) {
    const { ssid, requestId = null } = payload;

    const [rows] = await db.execute('SELECT * FROM mikrotiks WHERE router_id = ?', [routerID]);
    if (!rows.length) throw new Error('Router not found');
    const router = rows[0];

    // The only transition into this function is an owner-authenticated admin
    // retry or a poll authenticated with credentials minted by the consumed,
    // serial-bound enrollment session.
    const approvable = router.setup_status === 'pending' || router.setup_status === 'configuring';
    if (!approvable) {
        throw new Error(`Router is not awaiting approval (setup_status=${router.setup_status || 'unknown'})`);
    }

    if (!router.wireguard_public_key || !router.wireguard_private_key || !router.wireguard_ip) {
        const keypair = wireguardService.generateKeyPair();
        const presharedKey = wireguardService.generatePresharedKey();
        const assignedIp = router.wireguard_ip || await wireguardService.getNextAvailableIp();
        await wireguardService.saveRouterWireGuard(routerID, assignedIp, keypair.publicKey, keypair.privateKey, presharedKey);
    }

    const [fresh] = await db.execute('SELECT * FROM mikrotiks WHERE router_id = ?', [routerID]);
    const current = fresh[0];
    const assignedIp = current.wireguard_ip;
    await wireguardService.protectRouterKeyMaterial(routerID, current.wireguard_private_key, current.wireguard_preshared_key || '');

    // Add WG peer to the server + apply tunnel config
    const peerResult = await wireguardService.addPeerToServer(routerID, current.wireguard_public_key, assignedIp, { requestId });
    if (!peerResult.success || peerResult.applied !== true) {
        const operation = peerResult.operation || 'apply-peer';
        const stage = peerResult.stage || 'unknown-stage';
        logger.error('connectRouter: WireGuard host operation failed:', {
            operation, stage, errorId: peerResult.errorId || null,
            requestId: peerResult.requestId || requestId || null,
            code: peerResult.code || 'WG_HOST_PROVISIONING_FAILED',
            timestamp: peerResult.timestamp || null,
            diagnostic: peerResult.diagnostic || null,
            message: peerResult.message || 'No host-agent message was returned'
        });
        const operationLabel = operation === 'server-identity'
            ? 'WireGuard server identity preflight failed'
            : 'Failed to add WireGuard peer';
        const error = new Error(`${operationLabel} at ${stage}: ${peerResult.message || 'host agent returned no error detail'}`);
        error.code = peerResult.code || 'WG_HOST_PROVISIONING_FAILED';
        error.errorId = peerResult.errorId || null;
        error.requestId = peerResult.requestId || requestId;
        error.operation = operation;
        error.stage = stage;
        error.timestamp = peerResult.timestamp || null;
        error.diagnostic = peerResult.diagnostic || null;
        throw error;
    }

    // Set management host = WG IP (tunnel management, configurable from anywhere)
    // status uses the ENUM (offline until the router heartbeats ONLINE once configured)
    // wireguard_configured = 1 marks the router APPROVED: it makes the row
    // eligible for syncPeerFilesFromDb() so the peer descriptor survives
    // restarts/re-syncs instead of being reaped as "never configured".
    await db.execute(
        `UPDATE mikrotiks SET host = ?, status = 'offline', setup_status = 'configuring', setup_step = 2,
            wireguard_configured = 1, last_seen = NOW(), ssid = COALESCE(?, ssid)
         WHERE router_id = ?`,
        [assignedIp, ssid || null, routerID]
    );

    const [final] = await db.execute('SELECT * FROM mikrotiks WHERE router_id = ?', [routerID]);
    const result = final[0];

    return {
        router: result,
        routerId: routerID,
        assignedIp,
        wireguardIp: assignedIp,
        serverPublicKey: wireguardService.ensureServerKeys().publicKey,
        serverPublicIp: SERVER_PUBLIC_HOST,
        wgPort: wireguardService.listenPort,
        wgNetwork: wireguardService.networkCidr,
        status: 'configuring'
    };
}

/**
 * One-touch site bootstrap: dynamic version of
 * freeradius/mikrotik-zero-touch.ready.rsc with the CURRENT server
 * IP/port/secret baked in. Admin copies it (or sends via WhatsApp);
 * the site person pastes once into WebFig Terminal on the fresh router.
 * Everything after that is automatic (register → Connect → provision).
 */
function validateEnrollmentSessionId(sessionId) {
    if (!/^[0-9a-f-]{36}$/i.test(String(sessionId || ''))) throw new Error('A provisioning session ID is required');
    return String(sessionId);
}

// Step 1 prepares the reset router's certificate trust and clock, waits for
// verified NTP synchronization, then verifies physical identity with HTTPS.
function generatePreparationScript({ sessionId, preparationToken } = {}) {
    validateEnrollmentSessionId(sessionId);
    if (typeof preparationToken !== 'string' || preparationToken.length < 32) throw new Error('A preparation token is required');
    const responseFile = `hb-prep-${sessionId}.txt`;
    return `# HOTBANDO PREPARATION V1
# Run this step on the intended router only. It changes trust, timezone and NTP settings.
:local hbInitError ""
:onerror hbInitError in={
  /certificate settings set builtin-trust-anchors=trusted
  /system clock set time-zone-autodetect=no time-zone-name=Africa/Dar_es_Salaam
  :if ([:len [/system ntp client servers find where address="time.cloudflare.com"]] = 0) do={ /system ntp client servers add address=time.cloudflare.com }
  :if ([:len [/system ntp client servers find where address="time.google.com"]] = 0) do={ /system ntp client servers add address=time.google.com }
  /system ntp client set enabled=yes
  :local hbNtpSynchronized false
  :for hbNtpAttempt from=1 to=180 do={
    :if ($hbNtpSynchronized = false) do={
      :local hbNtpStatus [/system ntp client get status]
      :local hbNtpServer [/system ntp client get synced-server]
      :if (($hbNtpStatus = "synchronized") and ([:len $hbNtpServer] > 0) and ($hbNtpServer != "127.127.1.0")) do={
        :set hbNtpSynchronized true
      } else={
        :delay 1s
      }
    }
  }
  :if ($hbNtpSynchronized = false) do={ :error ("NTP synchronization timed out after 180 seconds; status=" . [/system ntp client get status]) }
  :local hbClockDate [/system clock get date]
  :local hbClockTime [/system clock get time]
  :if (([:len $hbClockDate] = 0) or ([:len $hbClockTime] = 0) or ([:find $hbClockDate "1970"] != nil)) do={ :error ("NTP reports synchronized but clock is not suitable for TLS validation; date=" . $hbClockDate) }
} do={
  :put ("HOTBANDO INITIALIZATION FAILED; HTTPS enrollment was not attempted. RouterOS error: " . $hbInitError)
}
:if ([:len $hbInitError] > 0) do={ :error "Router initialization failed; preparation request was not sent" }
:put ("Router clock synchronized by NTP: " . [/system ntp client get synced-server] . " at " . [/system clock get date] . " " . [/system clock get time])
# Enrollment begins only after trusted anchors and synchronized time are verified.
:onerror hbPrepError in={
  :local hbVersion [/system resource get version]
  :local hbSerial [/system routerboard get serial-number]
  :local hbIdentity [/system identity get name]
  :local hbModel [/system resource get board-name]
  :if ([:len $hbSerial] = 0) do={ :error "Physical router serial is unavailable" }
  :local hbResponseFile "${responseFile}"
  :do { /file remove [find name=$hbResponseFile] } on-error={}
  /tool fetch url="${PUBLIC_BASE_URL}/api/zero-touch/prepare" http-method=post http-header-field="Content-Type:application/x-www-form-urlencoded" http-data=("session_id=${sessionId}&preparation_token=${preparationToken}&serial=" . [:convert $hbSerial to=url] . "&identity=" . [:convert $hbIdentity to=url] . "&model=" . [:convert $hbModel to=url] . "&firmware=" . [:convert $hbVersion to=url] . "&routeros_version=" . [:convert $hbVersion to=url]) dst-path=$hbResponseFile output=file mode=https check-certificate=yes
  :local hbResponse [/file get [/file find name=$hbResponseFile] contents as-string]
  :local hbMarkerPosition [:find $hbResponse "# HOTBANDO-PREPARATION-VERIFIED-V1"]
  :if (([:typeof $hbMarkerPosition] = "nil") or ($hbMarkerPosition != 0)) do={
    :local hbErrorMarkerPosition [:find $hbResponse "# HOTBANDO-ERROR-V1"]
    :if ([:typeof $hbErrorMarkerPosition] != "nil") do={
      :if ($hbErrorMarkerPosition = 0) do={ :put "HotBando rejected preparation. Trace details follow:"; :put $hbResponse }
    }
    :error "Server did not verify preparation; do not continue"
  }
  :do { /file remove [find name=$hbResponseFile] } on-error={}
  :put "Preparation verified by HotBando. Return to the admin page for Step 2."
} do={
  :do { /file remove [find name="${responseFile}"] } on-error={}
  :put ("Server preparation failed after clock initialization; enrollment was not verified. RouterOS error: " . $hbPrepError)
}
`;
}

// Step 2 uses certificate-verified HTTPS as the standard authenticated,
// integrity-protected channel. It imports only the server's pending-only script
// after checking an ASCII protocol marker; no custom hash is called a MAC.
function generateRegistrationScript({ sessionId, registrationSecret, expectedSerial } = {}) {
    validateEnrollmentSessionId(sessionId);
    if (typeof registrationSecret !== 'string' || registrationSecret.length < 40) throw new Error('An active one-time registration credential is required');
    if (!expectedSerial || !String(expectedSerial).trim()) throw new Error('The intended router serial number is required');
    const responseFile = `hb-register-${sessionId}.rsc`;
    return `# HOTBANDO REGISTRATION V1
# Backend binds the session to its owner-selected normalized serial. The credential is POST-only and never printed.
:onerror hbRegisterError in={
  :local hbSerial [/system routerboard get serial-number]
  :if ([:len $hbSerial] = 0) do={ :error "Physical router serial is unavailable" }
  :local hbIdentity [/system identity get name]
  :local hbModel [/system resource get board-name]
  :local hbVersion [/system resource get version]
  :local hbResponseFile "${responseFile}"
  /certificate settings set builtin-trust-anchors=trusted
  :do { /file remove [find name=$hbResponseFile] } on-error={}
  /tool fetch url="${PUBLIC_BASE_URL}/api/zero-touch/register" http-method=post http-header-field="Content-Type:application/x-www-form-urlencoded" http-data=("session_id=${sessionId}&secret=${registrationSecret}&expected_serial=" . [:convert $hbSerial to=url] . "&serial=" . [:convert $hbSerial to=url] . "&identity=" . [:convert $hbIdentity to=url] . "&model=" . [:convert $hbModel to=url] . "&firmware=" . [:convert $hbVersion to=url] . "&routeros_version=" . [:convert $hbVersion to=url]) dst-path=$hbResponseFile mode=https check-certificate=yes
  :local hbResponse [/file get [/file find name=$hbResponseFile] contents as-string]
  :local hbMarkerPosition [:find $hbResponse "# HOTBANDO-REGISTRATION-VERIFIED-V1"]
  :if ([:typeof $hbMarkerPosition] = "nil") do={ :error "Server did not confirm registration; check the admin page before retrying" }
  :do { /import file-name=$hbResponseFile } on-error={ :error "Registration was accepted but the pending polling script did not import" }
  :do { /file remove [find name=$hbResponseFile] } on-error={}
  :put "Pending polling installed. Return to the admin page and verify registration."
} do={
  :do { /file remove [find name="${responseFile}"] } on-error={}
  :put ("Registration script stopped. Check the admin status before retrying. RouterOS error: " . $hbRegisterError)
}
`;
}

// Compatibility name: this now emits Step 1 only, never a multi-step bootstrap.
function generateBootstrapScript(options = {}) {
    return generatePreparationScript(options);
}

function generateWaitScript({ routerID, routerName, assignedIp, credentials }) {
    if (!credentials?.heartbeatToken || !credentials?.pollToken) {
        throw new Error('Per-router polling and heartbeat credentials are required');
    }
    return `# HOTBANDO-PENDING-ROUTER-V1
# Router: ${sanitize(routerID)} - ${sanitize(routerName)}
# Reserved WireGuard IP: ${sanitize(assignedIp)}
# Server scripts are accepted only over certificate-verified HTTPS.

:local hbPollSchedulers [/system scheduler find where name="hotbando-poll"]
:if ([:len $hbPollSchedulers] > 1) do={ :error "Duplicate HotBando poll schedulers; left unchanged" }
:if ([:len $hbPollSchedulers] = 1 and [/system scheduler get $hbPollSchedulers comment] != "HotBando poll v3") do={ :error "hotbando-poll is not verified as HotBando-owned; left unchanged" }
:local hbAppliedMarkerFiles [/file find where name="hotbando-config-applied.txt"]
:if ([:len $hbAppliedMarkerFiles] > 1) do={ :error "Duplicate HotBando applied-config markers; left unchanged" }
:if ([:len $hbAppliedMarkerFiles] = 1) do={
  :local hbAppliedMarkerText [/file get $hbAppliedMarkerFiles contents as-string]
  :local hbAppliedMarkerPosition [:find $hbAppliedMarkerText "# HOTBANDO-CONFIG-APPLIED-V1"]
  :if (([:typeof $hbAppliedMarkerPosition] = "nil") or ($hbAppliedMarkerPosition != 0)) do={ :error "hotbando-config-applied.txt exists without HotBando ownership; left unchanged" }
}
:local hbHeartbeatSchedulers [/system scheduler find where name="hotbando-heartbeat"]
:if ([:len $hbHeartbeatSchedulers] > 1) do={ :error "Duplicate HotBando heartbeat schedulers; left unchanged" }
:if ([:len $hbHeartbeatSchedulers] = 1 and [/system scheduler get $hbHeartbeatSchedulers comment] != "HotBando heartbeat v3") do={ :error "hotbando-heartbeat is not verified as HotBando-owned; left unchanged" }
:do { /system scheduler remove [find name="hotbando-poll" comment="HotBando poll v3"] } on-error={}
:do { :log info "HB_PROVISION_REMOVE scheduler HotBando-heartbeat"
/system scheduler remove [find name="hotbando-heartbeat" comment="HotBando heartbeat v3"] } on-error={}

/system scheduler add name="hotbando-poll" interval=2m start-time=startup on-event={
  :local hbRouterId "${sanitize(routerID)}"
  :local hbPollToken "${sanitize(credentials.pollToken)}"
  :local hbStatusFile "hb-provision-status.txt"
  :local hbPackageFile "hb-provision-package.rsc"
  :do { /file remove [find name=$hbStatusFile] } on-error={}
  :do { /file remove [find name=$hbPackageFile] } on-error={}
  :local hbStatusFailed false
  :onerror hbStatusError in={
    /tool fetch url="${PUBLIC_BASE_URL}/api/zero-touch/provision/status" http-method=post http-header-field="Content-Type:application/x-www-form-urlencoded" http-data=("router_id=" . [:convert $hbRouterId to=url] . "&credential=" . [:convert $hbPollToken to=url]) dst-path=$hbStatusFile mode=https check-certificate=yes idle-timeout=30s
  } do={
    :set hbStatusFailed true
    :log warning ("HotBando status fetch failed: " . $hbStatusError)
  }
  :if (!$hbStatusFailed) do={
    :local hbStatusSize 0
    :do { :set hbStatusSize [/file get [/file find name=$hbStatusFile] size] } on-error={ :set hbStatusSize 0 }
    :local hbStatus [/file get [/file find name=$hbStatusFile] contents as-string]
    :local hbPendingPosition [:find $hbStatus "# HOTBANDO-PENDING-V1"]
    :local hbErrorPosition [:find $hbStatus "# HOTBANDO-ERROR-V1"]
    :local hbConfiguredPosition [:find $hbStatus "# HOTBANDO-CONFIGURED-V1"]
    :local hbReadyPosition [:find $hbStatus "# HOTBANDO-PROVISION-READY-V1"]
    :local hbStatusHandled false
    :if (([:typeof $hbConfiguredPosition] != "nil") and ($hbConfiguredPosition = 0)) do={
      :set hbStatusHandled true
      # Stop polling only after the server has verified a fresh WireGuard
      # handshake and confirmed configured state.
      :do { /system scheduler remove [find name="hotbando-poll" comment="HotBando poll v3"] } on-error={}
      :do { /file remove [find name="hotbando-config-applied.txt"] } on-error={}
      :log info "HotBando provisioning confirmed by server; retry poller stopped"
    }
    :if (!$hbStatusHandled and ([:typeof $hbErrorPosition] != "nil") and ($hbErrorPosition = 0)) do={
      :set hbStatusHandled true
      :local hbErrorIdPosition [:find $hbStatus "error_id="]
      :local hbRequestIdPosition [:find $hbStatus "request_id="]
      :local hbHostErrorIdPosition [:find $hbStatus "host_error_id="]
      :local hbHostRequestIdPosition [:find $hbStatus "host_request_id="]
      :local hbErrorId "unavailable"
      :local hbRequestId "unavailable"
      :local hbHostErrorId "unavailable"
      :local hbHostRequestId "unavailable"
      :if ([:typeof $hbErrorIdPosition] != "nil") do={
        :local hbErrorIdStart ($hbErrorIdPosition + 9)
        :local hbErrorIdEnd [:find $hbStatus "\\n" $hbErrorIdStart]
        :if ([:typeof $hbErrorIdEnd] != "nil") do={ :set hbErrorId [:pick $hbStatus $hbErrorIdStart $hbErrorIdEnd] }
      }
      :if ([:typeof $hbRequestIdPosition] != "nil") do={
        :local hbRequestIdStart ($hbRequestIdPosition + 11)
        :local hbRequestIdEnd [:find $hbStatus "\\n" $hbRequestIdStart]
        :if ([:typeof $hbRequestIdEnd] != "nil") do={ :set hbRequestId [:pick $hbStatus $hbRequestIdStart $hbRequestIdEnd] }
      }
      :if ([:typeof $hbHostErrorIdPosition] != "nil") do={
        :local hbHostErrorIdStart ($hbHostErrorIdPosition + 14)
        :local hbHostErrorIdEnd [:find $hbStatus "\\n" $hbHostErrorIdStart]
        :if ([:typeof $hbHostErrorIdEnd] != "nil") do={ :set hbHostErrorId [:pick $hbStatus $hbHostErrorIdStart $hbHostErrorIdEnd] }
      }
      :if ([:typeof $hbHostRequestIdPosition] != "nil") do={
        :local hbHostRequestIdStart ($hbHostRequestIdPosition + 16)
        :local hbHostRequestIdEnd [:find $hbStatus "\\n" $hbHostRequestIdStart]
        :if ([:typeof $hbHostRequestIdEnd] != "nil") do={ :set hbHostRequestId [:pick $hbStatus $hbHostRequestIdStart $hbHostRequestIdEnd] }
      }
      :log error ("HotBando status ERROR bytes=" . $hbStatusSize . " error_id=" . $hbErrorId . " request_id=" . $hbRequestId . " host_error_id=" . $hbHostErrorId . " host_request_id=" . $hbHostRequestId)
    }
    :if (!$hbStatusHandled and ([:typeof $hbPendingPosition] != "nil") and ($hbPendingPosition = 0)) do={
      :log info ("HotBando status PENDING bytes=" . $hbStatusSize . "; requesting one host-confirmed package attempt")
    }
    :if (!$hbStatusHandled and (([:typeof $hbReadyPosition] = "nil" or $hbReadyPosition != 0) and ([:typeof $hbPendingPosition] = "nil" or $hbPendingPosition != 0))) do={
      :set hbStatusHandled true
      :log error ("HotBando status response rejected: unknown first-line marker bytes=" . $hbStatusSize)
    }
    :if (!$hbStatusHandled and ((([:typeof $hbReadyPosition] != "nil") and ($hbReadyPosition = 0)) or (([:typeof $hbPendingPosition] != "nil") and ($hbPendingPosition = 0)))) do={
      :set hbStatusHandled true
      :local hbAppliedMarkerFiles [/file find where name="hotbando-config-applied.txt"]
      :local hbConfigAlreadyApplied false
      :if ([:len $hbAppliedMarkerFiles] = 1) do={
        :local hbAppliedMarkerText [/file get $hbAppliedMarkerFiles contents as-string]
        :local hbAppliedMarkerPosition [:find $hbAppliedMarkerText "# HOTBANDO-CONFIG-APPLIED-V1"]
        :if (([:typeof $hbAppliedMarkerPosition] != "nil") and ($hbAppliedMarkerPosition = 0)) do={ :set hbConfigAlreadyApplied true }
      }
      :if (!$hbConfigAlreadyApplied) do={
      :local hbConfigFetchFailed false
      :onerror hbConfigFetchError in={
        /tool fetch url="${PUBLIC_BASE_URL}/api/zero-touch/provision" http-method=post http-header-field="Content-Type:application/x-www-form-urlencoded" http-data=("router_id=" . [:convert $hbRouterId to=url] . "&credential=" . [:convert $hbPollToken to=url]) dst-path=$hbPackageFile mode=https check-certificate=yes idle-timeout=30s
      } do={
        :set hbConfigFetchFailed true
        :log error ("HotBando package fetch failed: " . $hbConfigFetchError)
      }
      :if (!$hbConfigFetchFailed) do={
        :local hbPackageSize 0
        :do { :set hbPackageSize [/file get [/file find name=$hbPackageFile] size] } on-error={ :set hbPackageSize 0 }
        :if ($hbPackageSize > 300) do={
          :local hbPackageText [/file get [/file find name=$hbPackageFile] contents as-string]
          :local hbPackageMarkerPosition [:find $hbPackageText "# HOTBANDO-PROVISION-V1"]
          :local hbPendingPackagePosition [:find $hbPackageText "# HOTBANDO-PENDING-V1"]
          :local hbErrorPackagePosition [:find $hbPackageText "# HOTBANDO-ERROR-V1"]
          :local hbConfiguredPackagePosition [:find $hbPackageText "# HOTBANDO-CONFIGURED-V1"]
          :log info ("HotBando package response bytes=" . $hbPackageSize . " provision_marker=" . $hbPackageMarkerPosition . " pending_marker=" . $hbPendingPackagePosition . " error_marker=" . $hbErrorPackagePosition . " configured_marker=" . $hbConfiguredPackagePosition)
          :local hbPackageHandled false
          :if (([:typeof $hbPackageMarkerPosition] != "nil") and ($hbPackageMarkerPosition = 0)) do={
            :set hbPackageHandled true
            :local hbPackageIdPosition [:find $hbPackageText "# HOTBANDO-PACKAGE-ID: "]
            :local hbPackageId "unavailable"
            :if ([:typeof $hbPackageIdPosition] != "nil") do={
              :local hbPackageIdStart ($hbPackageIdPosition + 23)
              :local hbPackageIdEnd [:find $hbPackageText "\\n" $hbPackageIdStart]
              :if ([:typeof $hbPackageIdEnd] != "nil") do={ :set hbPackageId [:pick $hbPackageText $hbPackageIdStart $hbPackageIdEnd] }
            }
            :log info ("HB_CONFIG_TRACE package_id=" . $hbPackageId . " package_bytes=" . $hbPackageSize)
            :onerror hbImportError in={ /import file-name=$hbPackageFile } do={
              # RouterOS returns a parser/runtime message with line/column when
              # available. Do not log the package or credential values.
              :log error ("HotBando approved config import failed: " . $hbImportError)
            }
          }
          :if (!$hbPackageHandled and ([:typeof $hbPendingPackagePosition] != "nil") and ($hbPendingPackagePosition = 0)) do={
            :set hbPackageHandled true
            :log info ("HotBando package state changed to PENDING bytes=" . $hbPackageSize . "; no import performed")
          }
          :if (!$hbPackageHandled and ([:typeof $hbConfiguredPackagePosition] != "nil") and ($hbConfiguredPackagePosition = 0)) do={
            :set hbPackageHandled true
            :do { /system scheduler remove [find name="hotbando-poll" comment="HotBando poll v3"] } on-error={}
            :do { /file remove [find name="hotbando-config-applied.txt"] } on-error={}
            :log info ("HotBando package state changed to CONFIGURED bytes=" . $hbPackageSize . "; retry poller stopped")
          }
          :if (!$hbPackageHandled and ([:typeof $hbErrorPackagePosition] != "nil") and ($hbErrorPackagePosition = 0)) do={
            :set hbPackageHandled true
            :local hbPackageErrorIdPosition [:find $hbPackageText "error_id="]
            :local hbPackageRequestIdPosition [:find $hbPackageText "request_id="]
            :local hbPackageHostErrorIdPosition [:find $hbPackageText "host_error_id="]
            :local hbPackageHostRequestIdPosition [:find $hbPackageText "host_request_id="]
            :local hbPackageErrorId "unavailable"
            :local hbPackageRequestId "unavailable"
            :local hbPackageHostErrorId "unavailable"
            :local hbPackageHostRequestId "unavailable"
            :if ([:typeof $hbPackageErrorIdPosition] != "nil") do={
              :local hbPackageErrorIdStart ($hbPackageErrorIdPosition + 9)
              :local hbPackageErrorIdEnd [:find $hbPackageText "\\n" $hbPackageErrorIdStart]
              :if ([:typeof $hbPackageErrorIdEnd] != "nil") do={ :set hbPackageErrorId [:pick $hbPackageText $hbPackageErrorIdStart $hbPackageErrorIdEnd] }
            }
            :if ([:typeof $hbPackageRequestIdPosition] != "nil") do={
              :local hbPackageRequestIdStart ($hbPackageRequestIdPosition + 11)
              :local hbPackageRequestIdEnd [:find $hbPackageText "\\n" $hbPackageRequestIdStart]
              :if ([:typeof $hbPackageRequestIdEnd] != "nil") do={ :set hbPackageRequestId [:pick $hbPackageText $hbPackageRequestIdStart $hbPackageRequestIdEnd] }
            }
            :if ([:typeof $hbPackageHostErrorIdPosition] != "nil") do={
              :local hbPackageHostErrorIdStart ($hbPackageHostErrorIdPosition + 14)
              :local hbPackageHostErrorIdEnd [:find $hbPackageText "\\n" $hbPackageHostErrorIdStart]
              :if ([:typeof $hbPackageHostErrorIdEnd] != "nil") do={ :set hbPackageHostErrorId [:pick $hbPackageText $hbPackageHostErrorIdStart $hbPackageHostErrorIdEnd] }
            }
            :if ([:typeof $hbPackageHostRequestIdPosition] != "nil") do={
              :local hbPackageHostRequestIdStart ($hbPackageHostRequestIdPosition + 16)
              :local hbPackageHostRequestIdEnd [:find $hbPackageText "\\n" $hbPackageHostRequestIdStart]
              :if ([:typeof $hbPackageHostRequestIdEnd] != "nil") do={ :set hbPackageHostRequestId [:pick $hbPackageText $hbPackageHostRequestIdStart $hbPackageHostRequestIdEnd] }
            }
            :log error ("HotBando package ERROR bytes=" . $hbPackageSize . " error_id=" . $hbPackageErrorId . " request_id=" . $hbPackageRequestId . " host_error_id=" . $hbPackageHostErrorId . " host_request_id=" . $hbPackageHostRequestId)
          }
          :if (!$hbPackageHandled) do={ :log error ("HotBando configuration response rejected: unknown first-line marker bytes=" . $hbPackageSize) }
        } else={
          :log error ("HotBando configuration response rejected: package is missing or too small; bytes=" . $hbPackageSize)
        }
      }
      } else={
        :log info "HotBando configuration already applied; waiting for server handshake verification"
      }
    }
    }
  }
  :do { /file remove [find name=$hbStatusFile] } on-error={}
  :do { /file remove [find name=$hbPackageFile] } on-error={}
} comment="HotBando poll v3"

/system scheduler add name="hotbando-heartbeat" interval=2m start-time=startup on-event={
  :local hbRouterId "${sanitize(routerID)}"
  :local hbHeartbeatToken "${sanitize(credentials.heartbeatToken)}"
  :onerror hbHeartbeatError in={
    /tool fetch url="${PUBLIC_BASE_URL}/api/zero-touch/heartbeat" http-method=post http-header-field="Content-Type:application/x-www-form-urlencoded" http-data=("router_id=" . [:convert $hbRouterId to=url] . "&credential=" . [:convert $hbHeartbeatToken to=url]) mode=https keep-result=no check-certificate=yes
  } do={ :log warning ("HotBando heartbeat request failed: " . $hbHeartbeatError) }
} comment="HotBando heartbeat v3"
:put "Router enrollment is registered. HotBando will apply the approved VPN configuration automatically after the host confirms the peer."
`;
}

function extractSchedulerEvent(source, name) {
    const addAt = source.indexOf(`/system scheduler add name="${name}"`);
    const eventAt = source.indexOf('on-event={', addAt);
    if (addAt < 0 || eventAt < 0) throw new Error(`Unable to extract generated ${name} scheduler event`);
    const start = eventAt + 'on-event={'.length;
    let depth = 1;
    for (let i = start; i < source.length; i++) {
        if (source[i] === '{') depth++;
        else if (source[i] === '}' && --depth === 0) return source.slice(start, i);
    }
    throw new Error(`Unterminated generated ${name} scheduler event`);
}

function generatePollerRefreshScript({ routerID, routerName, assignedIp, credentials }) {
    if (!credentials?.heartbeatToken || !credentials?.pollToken) throw new Error('Per-router polling and heartbeat credentials are required');
    const base = generateWaitScript({ routerID, routerName, assignedIp, credentials });
    const pollEvent = extractSchedulerEvent(base, 'hotbando-poll');
    const heartbeatEvent = extractSchedulerEvent(base, 'hotbando-heartbeat');
    const id = sanitize(routerID);
    const poll = sanitize(credentials.pollToken);
    const activationPrelude = `
  :local hbRefreshPoller [/system scheduler find where comment="HotBando poll refresh v1"]
  :if ([:len $hbRefreshPoller] = 1) do={
  :local hbRefreshFile "hb-refresh-activate.txt"
  :do { /file remove [find name=$hbRefreshFile] } on-error={}
  :local hbActivationFailed false
  :onerror hbActivationError in={
    /tool fetch url="${PUBLIC_BASE_URL}/api/zero-touch/poller-refresh/activate" http-method=post http-header-field="Content-Type:application/x-www-form-urlencoded" http-data=("router_id=${id}&credential=" . [:convert "${poll}" to=url]) dst-path=$hbRefreshFile mode=https check-certificate=yes idle-timeout=30s
  } do={ :set hbActivationFailed true; :log warning ("HotBando poller activation retry failed: " . $hbActivationError) }
  :if (!$hbActivationFailed) do={
    :local hbActivationResponse [/file get [/file find name=$hbRefreshFile] contents as-string]
    :local hbActivated [:find $hbActivationResponse "# HOTBANDO-REFRESH-ACTIVATED-V1"]
    :if (([:typeof $hbActivated] != "nil") and ($hbActivated = 0)) do={
      :local hbRefreshPoll [/system scheduler find where comment="HotBando poll refresh v1"]
      :local hbRefreshHeartbeat [/system scheduler find where comment="HotBando heartbeat refresh v1"]
      :if ([:len $hbRefreshHeartbeat] = 0) do={ :set hbRefreshHeartbeat [/system scheduler find where name="hotbando-heartbeat" and comment="HotBando heartbeat v3"] }
      :if (([:len $hbRefreshPoll] = 1) and ([:len $hbRefreshHeartbeat] = 1)) do={
        :local hbLegacyPoll [/system scheduler find where name="hotbando-poll" and comment="HotBando poll v3"]
        :local hbLegacyHeartbeat [/system scheduler find where name="hotbando-heartbeat" and comment="HotBando heartbeat v3"]
        :if (([:len $hbLegacyPoll] = 1) and ($hbLegacyPoll != $hbRefreshPoll)) do={ /system scheduler remove numbers=$hbLegacyPoll }
        :if (([:len $hbLegacyHeartbeat] = 1) and ($hbLegacyHeartbeat != $hbRefreshHeartbeat)) do={ /system scheduler remove numbers=$hbLegacyHeartbeat }
        /system scheduler set $hbRefreshPoll name="hotbando-poll" comment="HotBando poll refresh v1"
        /system scheduler set $hbRefreshHeartbeat name="hotbando-heartbeat" comment="HotBando heartbeat refresh v1"
        /system scheduler enable numbers=$hbRefreshHeartbeat
        /system scheduler set $hbRefreshHeartbeat comment="HotBando heartbeat v3"
        /system scheduler set $hbRefreshPoll comment="HotBando poll v3"
        :log info "HotBando replacement poller activated; previous schedulers retired"
      } else={
        :log error ("HotBando activation confirmed but candidate scheduler set is incomplete poll=" . [:len $hbRefreshPoll] . " heartbeat=" . [:len $hbRefreshHeartbeat])
      }
    } else={
      :local hbActivationErrorPosition [:find $hbActivationResponse "# HOTBANDO-ERROR-V1"]
      :if (([:typeof $hbActivationErrorPosition] != "nil") and ($hbActivationErrorPosition = 0)) do={
        :local hbActivationErrorId "unavailable"
        :local hbActivationErrorCode "unavailable"
        :local hbActivationRequestId "unavailable"
        :local hbActivationErrorIdPosition [:find $hbActivationResponse "error_id="]
        :local hbActivationErrorCodePosition [:find $hbActivationResponse "error_code="]
        :local hbActivationRequestIdPosition [:find $hbActivationResponse "request_id="]
        :if ([:typeof $hbActivationErrorIdPosition] != "nil") do={
          :local hbStart ($hbActivationErrorIdPosition + 9)
          :local hbEnd [:find $hbActivationResponse "\n" $hbStart]
          :if ([:typeof $hbEnd] != "nil") do={ :set hbActivationErrorId [:pick $hbActivationResponse $hbStart $hbEnd] }
        }
        :if ([:typeof $hbActivationErrorCodePosition] != "nil") do={
          :local hbStart ($hbActivationErrorCodePosition + 11)
          :local hbEnd [:find $hbActivationResponse "\n" $hbStart]
          :if ([:typeof $hbEnd] != "nil") do={ :set hbActivationErrorCode [:pick $hbActivationResponse $hbStart $hbEnd] }
        }
        :if ([:typeof $hbActivationRequestIdPosition] != "nil") do={
          :local hbStart ($hbActivationRequestIdPosition + 11)
          :local hbEnd [:find $hbActivationResponse "\n" $hbStart]
          :if ([:typeof $hbEnd] != "nil") do={ :set hbActivationRequestId [:pick $hbActivationResponse $hbStart $hbEnd] }
        }
        :log error ("HotBando activation rejected error_id=" . $hbActivationErrorId . " error_code=" . $hbActivationErrorCode . " request_id=" . $hbActivationRequestId)
      } else={
        :log error ("HotBando activation response missing success marker bytes=" . [:len $hbActivationResponse])
      }
    }
  }
  :do { /file remove [find name=$hbRefreshFile] } on-error={}
  }
`;
    // Only the replacement poll scheduler retries activation. The refresh
    // launcher and heartbeat scheduler must not race that one authority.
    const pollCandidateEvent = `${activationPrelude}${pollEvent}`;
    const heartbeatCandidateEvent = heartbeatEvent;
    return `:log info "HB_POLLER_REFRESH_V1 router=${id}"
# Router: ${id} - ${sanitize(routerName)}
# Reserved WireGuard IP: ${sanitize(assignedIp)}
# Existing schedulers remain until staged credentials are verified and activated.

:local hbOldPoll [/system scheduler find where name="hotbando-poll"]
:if ([:len $hbOldPoll] > 1) do={ :error "Duplicate existing poll schedulers; left unchanged" }
:if ([:len $hbOldPoll] = 1 and [/system scheduler get $hbOldPoll comment] != "HotBando poll v3") do={ :error "Existing poll scheduler ownership conflict; left unchanged" }
:local hbOldHeartbeat [/system scheduler find where name="hotbando-heartbeat"]
:if ([:len $hbOldHeartbeat] > 1) do={ :error "Duplicate existing heartbeat schedulers; left unchanged" }
:if ([:len $hbOldHeartbeat] = 1 and [/system scheduler get $hbOldHeartbeat comment] != "HotBando heartbeat v3") do={ :error "Existing heartbeat scheduler ownership conflict; left unchanged" }
:local hbCandidatePoll [/system scheduler find where name="hotbando-poll-next"]
:if ([:len $hbCandidatePoll] > 1) do={ :error "Duplicate candidate poll schedulers; left unchanged" }
:if ([:len $hbCandidatePoll] = 1 and [/system scheduler get $hbCandidatePoll comment] != "HotBando poll refresh v1") do={ :error "Candidate poll scheduler ownership conflict; left unchanged" }
:local hbCandidateHeartbeat [/system scheduler find where name="hotbando-heartbeat-next"]
:if ([:len $hbCandidateHeartbeat] > 1) do={ :error "Duplicate candidate heartbeat schedulers; left unchanged" }
:if ([:len $hbCandidateHeartbeat] = 1 and [/system scheduler get $hbCandidateHeartbeat comment] != "HotBando heartbeat refresh v1") do={ :error "Candidate heartbeat scheduler ownership conflict; left unchanged" }
:do { /system scheduler remove [find name="hotbando-poll-next" comment="HotBando poll refresh v1"] } on-error={}
:do { /system scheduler remove [find name="hotbando-heartbeat-next" comment="HotBando heartbeat refresh v1"] } on-error={}
/system scheduler add name="hotbando-poll-next" interval=2m start-time=startup disabled=yes on-event={${pollCandidateEvent}
} comment="HotBando poll refresh v1"
/system scheduler add name="hotbando-heartbeat-next" interval=2m start-time=startup disabled=yes on-event={${heartbeatCandidateEvent}
} comment="HotBando heartbeat refresh v1"

:local hbVerifyFile "hb-refresh-verify.txt"
:do { /file remove [find name=$hbVerifyFile] } on-error={}
:local hbVerifyFailed false
:onerror hbVerifyError in={
  /tool fetch url="${PUBLIC_BASE_URL}/api/zero-touch/poller-refresh/verify" http-method=post http-header-field="Content-Type:application/x-www-form-urlencoded" http-data=("router_id=${id}&credential=" . [:convert "${poll}" to=url]) dst-path=$hbVerifyFile mode=https check-certificate=yes idle-timeout=30s
} do={ :set hbVerifyFailed true; :log error ("HotBando staged poller verification request failed: " . $hbVerifyError) }
:local hbVerifyMarker nil
:if (!$hbVerifyFailed) do={ :local hbVerifyResponse [/file get [/file find name=$hbVerifyFile] contents as-string]; :set hbVerifyMarker [:find $hbVerifyResponse "# HOTBANDO-REFRESH-VERIFIED-V1"] }
:do { /file remove [find name=$hbVerifyFile] } on-error={}
:if (([:typeof $hbVerifyMarker] = "nil") or ($hbVerifyMarker != 0)) do={ :error "Staged poller verification failed; existing schedulers remain active" }
:local hbCandidatePoll [/system scheduler find where name="hotbando-poll-next" and comment="HotBando poll refresh v1"]
:local hbCandidateHeartbeat [/system scheduler find where name="hotbando-heartbeat-next" and comment="HotBando heartbeat refresh v1"]
:if (([:len $hbCandidatePoll] != 1) or ([:len $hbCandidateHeartbeat] != 1)) do={ :error "Verified candidate schedulers are missing; existing schedulers remain active" }
# The replacement poll scheduler is the sole activation authority. It retries
# activation on its regular interval if the request or response is interrupted.
/system scheduler enable numbers=$hbCandidatePoll
:put "HotBando poller refresh staged; existing schedulers remain until the replacement poller confirms activation."
`;
}

/**
 * Provision a router end-to-end and return the generated RouterOS script.
 * (Used when serving the FULL config to an approved router.)
 */
async function provisionRouter(payload = {}) {
    const {
        serial, identity, model, firmware, publicIp, routerId, locationId, ssid, requestId = null
    } = payload;

    if (!serial && !routerId) {
        throw new Error('serial_number or router_id is required');
    }

    let { router } = await resolveRouter({ serial, identity, model, firmware, publicIp, routerId, locationId });
    const routerID = router.router_id;
    let hostPeerConfirmed = false;

    // A pending router is host-confirmed and packaged in this one request. The
    // preceding status request is deliberately read-only, avoiding a duplicate
    // peer apply across the status/package transition.
    if (router.setup_status === 'pending') {
        const connected = await connectRouter(routerID, { requestId });
        hostPeerConfirmed = true;
        const [updatedRows] = await db.execute('SELECT * FROM mikrotiks WHERE router_id = ?', [routerID]);
        router = updatedRows[0] || connected.router;
    }
    if (router.setup_status === 'configured') {
        return { router, assignedIp: router.wireguard_ip, script: '# HotBando CONFIGURED: no repeated import\n', pending: true, status: 'configured' };
    }
    if (router.setup_status !== 'configuring') {
        throw new Error(`Router is not approved for configuration (setup_status=${router.setup_status || 'unknown'})`);
    }

    const [rows] = await db.execute('SELECT * FROM mikrotiks WHERE router_id = ?', [routerID]);
    const current = rows[0];
    if (!current) throw new Error('Router not found after resolve');

    const assignedIp = current.wireguard_ip || await wireguardService.getNextAvailableIp();
    await wireguardService.protectRouterKeyMaterial(routerID, current.wireguard_private_key, current.wireguard_preshared_key || '');

    const serverKeys = wireguardService.ensureServerKeys();

    // Ensure the WG peer is present on the server (re-applying configs can re-trigger)
    const peerResult = hostPeerConfirmed ? { success: true, applied: true } :
        await wireguardService.addPeerToServer(routerID, current.wireguard_public_key, assignedIp, { requestId });
    if (!peerResult?.success || peerResult.applied !== true) {
        const operation = peerResult?.operation || 'apply-peer';
        const stage = peerResult?.stage || 'unknown-stage';
        const label = operation === 'server-identity' ? 'WireGuard server identity preflight failed' : 'WireGuard host has not confirmed router peer readiness';
        const error = new Error(`${label} at ${stage}: ${peerResult?.message || 'host agent returned no error detail'}`);
        error.code = peerResult?.code || 'WG_HOST_PROVISIONING_FAILED';
        error.errorId = peerResult?.errorId || null;
        error.requestId = peerResult?.requestId || requestId;
        error.operation = operation;
        error.stage = stage;
        error.timestamp = peerResult?.timestamp || null;
        error.diagnostic = peerResult?.diagnostic || null;
        throw error;
    }

    const credentials = await require('../services/routerCredentials').getRouterCredentialSet(routerID);
    if (!credentials) throw new Error('Router credentials are missing or revoked');
    const draftScript = generateProvisionScript({
        router: current,
        routerID,
        assignedIp,
        credentials,
        wireguard: {
            routerPublicKey: current.wireguard_public_key,
            routerPrivateKey: decrypt(current.wireguard_private_key),
            serverPublicKey: serverKeys.publicKey,
            presharedKey: decrypt(current.wireguard_preshared_key)
        }
    });
    const configRevision = crypto.createHash('sha256').update(draftScript, 'utf8').digest('hex').slice(0, 16);
    const script = generateProvisionScript({
        router: current,
        routerID,
        assignedIp,
        credentials,
        configRevision,
        wireguard: {
            routerPublicKey: current.wireguard_public_key,
            routerPrivateKey: decrypt(current.wireguard_private_key),
            serverPublicKey: serverKeys.publicKey,
            presharedKey: decrypt(current.wireguard_preshared_key)
        }
    });
    try {
        await db.execute('UPDATE mikrotiks SET config_revision = ? WHERE router_id = ?', [configRevision, routerID]);
    } catch (_) {
        // Older mocks/schemas without config_revision column still deliver script.
    }

    return {
        router: current,
        assignedIp,
        configRevision,
        serverPublicKey: serverKeys.publicKey,
        serverPublicIp: SERVER_PUBLIC_HOST,
        wgPort: wireguardService.listenPort,
        wgNetwork: wireguardService.networkCidr,
        radiusSecret: RADIUS_SECRET,
        ssid: ssid || current.ssid || DEFAULT_SSID,
        script,
        created: false
    };
}

function serverWalledGardenRules() {
    const rules = [];

    // Allow the portal hostname(s). Captive clients may reach the portal via
    // the configured host or the www alias. These are HTTP-level rules, so they
    // belong in /ip hotspot walled-garden (dst-address is read-only there).
    if (!SERVER_PUBLIC_IS_IP) {
        rules.push(`/ip hotspot walled-garden add action=allow dst-host="${SERVER_PUBLIC_HOST}" comment="HotBando server"`);
        if (!/^www\./i.test(SERVER_PUBLIC_HOST)) {
            rules.push(`/ip hotspot walled-garden add action=allow dst-host="www.${SERVER_PUBLIC_HOST}" comment="HotBando server (www)"`);
        }
        const appHost = (() => {
            try { return new URL(PUBLIC_BASE_URL).hostname; } catch (e) { return ''; }
        })();
        if (appHost && appHost !== SERVER_PUBLIC_HOST && !/^www\./i.test(appHost)) {
            rules.push(`/ip hotspot walled-garden add action=allow dst-host="${appHost}" comment="HotBando portal"`);
            rules.push(`/ip hotspot walled-garden add action=allow dst-host="www.${appHost}" comment="HotBando portal (www)"`);
        }
    }

    // IP-level rules must use the separate menu, where the action is accept.
    const serverIp = process.env.SERVER_PUBLIC_IP || SERVER_PUBLIC_HOST;
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(serverIp)) {
        rules.push(`/ip hotspot walled-garden ip add action=accept dst-address=${serverIp} comment="HotBando server IP"`);
    }

    return rules.join('\n');
}

/**
 * Build the full RouterOS provisioning script from the bootstrap template.
 */
function generateProvisionScript({ router, routerID, assignedIp, wireguard, credentials, configRevision = null }) {
    if (!credentials?.heartbeatToken) throw new Error('Per-router heartbeat credential is required to generate the provisioning script');
    const serverKeys = wireguardService.ensureServerKeys();
    const expectedRevision = String(configRevision || crypto.createHash('sha256').update(`${routerID}:${assignedIp}:${wireguard?.routerPublicKey || ''}`).digest('hex').slice(0, 16));
    const ssid = router.ssid || DEFAULT_SSID;
    const hotspotCidr = normalizeCidr(HOTSPOT_NET);
    const [hotspotNetBase, hotspotPrefixLen = '24'] = hotspotCidr.split('/');
    // First 3 octets for pool ranges (e.g., 10.5.50 from 10.5.50.0)
    const hotspotNetPrefix = hotspotNetBase.replace(/\.\d+$/, '');
    // RB2011UiAS-2HnD runs the legacy wireless package even on RouterOS 7.19.
    // Do not emit the newer /interface wifi configuration.ssid command: that
    // unsupported property causes RouterOS to reject the entire imported file
    // during parsing, before any provisioning commands can run.
    const isRb2011LegacyWireless = /\bRB2011UiAS-2HnD\b/i.test(String(router.model || ''));
    const wifiBridgeMigration = `
# Radio bridge migration is deliberately delayed until DHCP, HotSpot, NAT, DNS
# and RADIUS have been configured and validated below.
:local hbReadyBridge [/interface bridge find where name="bridge-hotbando" and comment="HotBando hotspot bridge" and disabled=no]
:local hbReadyAddress [/ip address find where interface="bridge-hotbando" and address="${HOTSPOT_IP}/${hotspotPrefixLen}" and comment="HotBando hotspot gateway"]
:local hbReadyPool [/ip pool find where name="hotbando-pool" and comment="HotBando client pool" and ranges="${hotspotNetPrefix}.100-${hotspotNetPrefix}.200"]
:local hbReadyDhcp [/ip dhcp-server find where name="hotbando-dhcp" and interface="bridge-hotbando" and address-pool="hotbando-pool" and disabled=no and comment="HotBando DHCP"]
:local hbReadyDhcpNetwork [/ip dhcp-server network find where address="${hotspotCidr}" and gateway="${HOTSPOT_IP}" and dns-server="${HOTSPOT_IP}"]
:local hbReadyProfile [/ip hotspot profile find where name="hotbando-profile"]
:local hbReadyHotspot [/ip hotspot find where name="hotbando-server" and interface="bridge-hotbando" and address-pool="hotbando-pool" and profile="hotbando-profile" and disabled=no]
:local hbReadyMasquerade [/ip firewall nat find where comment="HotBando masquerade" and chain="srcnat" and src-address="${hotspotCidr}" and action="masquerade"]
:local hbReadyDnsUdpCandidates [/ip firewall nat find where comment="HotBando dns"]
:local hbReadyDnsUdpStaticCandidates [/ip firewall nat find where comment="HotBando dns" and dynamic=no and invalid=no]
:local hbReadyDnsUdp [/ip firewall nat find where comment="HotBando dns" and chain="dstnat" and protocol="udp" and dst-port="53" and in-interface="bridge-hotbando" and action="redirect" and to-ports="53" and dynamic=no and invalid=no]
:local hbReadyDnsUdpEnabled false
:if ([:len $hbReadyDnsUdp] = 1) do={
  :foreach hbReadyDnsUdpId in=$hbReadyDnsUdp do={
    :local hbDnsUdpDisabled [/ip firewall nat get $hbReadyDnsUdpId disabled]
    :if ($hbDnsUdpDisabled = false) do={ :set hbReadyDnsUdpEnabled true }
  }
}
:local hbReadyDnsTcp [/ip firewall nat find where comment="HotBando dns" and chain="dstnat" and protocol="tcp" and dst-port="53" and in-interface="bridge-hotbando" and action="redirect" and to-ports="53" and dynamic=no and invalid=no]
:local hbReadyDnsTcpEnabled false
:if ([:len $hbReadyDnsTcp] = 1) do={
  :foreach hbReadyDnsTcpId in=$hbReadyDnsTcp do={
    :local hbDnsTcpDisabled [/ip firewall nat get $hbReadyDnsTcpId disabled]
    :if ($hbDnsTcpDisabled = false) do={ :set hbReadyDnsTcpEnabled true }
  }
}
:local hbReadyRadius [/radius find where comment="HotBando FreeRADIUS" and address="${wireguardService.serverIp}" and service="hotspot" and authentication-port="1812" and accounting-port="1813"]
:local hbReadyUsesRadius false
:if ([:len $hbReadyProfile] = 1) do={ :set hbReadyUsesRadius [/ip hotspot profile get $hbReadyProfile use-radius] }
:local hbReadyDnsUdpInput [/ip firewall filter find where comment="HotBando DNS" and chain="input" and protocol="udp" and dst-port="53" and in-interface="bridge-hotbando" and action="accept"]
:local hbReadyDnsTcpInput [/ip firewall filter find where comment="HotBando DNS" and chain="input" and protocol="tcp" and dst-port="53" and in-interface="bridge-hotbando" and action="accept"]
:local hbReadyDhcpInput [/ip firewall filter find where comment="HotBando DHCP" and chain="input" and dynamic=no]
:local hbReadyHttpInput [/ip firewall filter find where comment="HotBando HotSpot input" and chain="input" and dynamic=no]
:if ([:len $hbReadyBridge] != 1) do={ :error "Radio migration blocked: owned bridge is not ready; wlan ports were not moved" }
:if ([:len $hbReadyAddress] != 1) do={ :error "Radio migration blocked: hotspot IP missing" }
:if ([:len $hbReadyPool] != 1) do={ :error "Radio migration blocked: DHCP pool missing" }
:if ([:len $hbReadyDhcp] != 1) do={ :error "Radio migration blocked: DHCP server missing" }
:if ([:len $hbReadyDhcpNetwork] != 1) do={ :error "Radio migration blocked: DHCP net missing" }
:if ([:len $hbReadyProfile] != 1) do={ :error "Radio migration blocked: HS profile missing" }
:if ([:len $hbReadyHotspot] != 1) do={ :error "Radio migration blocked: HS server missing" }
:if ([:len $hbReadyMasquerade] != 1) do={ :error "Radio migration blocked: NAT masquerade missing" }
:local hbReadyDnsUdpCount [:len $hbReadyDnsUdp]
:local hbReadyDnsUdpGuardPass false
:if ($hbReadyDnsUdpCount = 1 and $hbReadyDnsUdpEnabled = true) do={ :set hbReadyDnsUdpGuardPass true }
:log error ("HB DNS GUARD UDP matches=" . $hbReadyDnsUdpCount . " enabled=" . $hbReadyDnsUdpEnabled . " pass=" . $hbReadyDnsUdpGuardPass)
:foreach hbReadyDnsUdpId in=$hbReadyDnsUdp do={
  :local hbDnsUdpDisabled [/ip firewall nat get $hbReadyDnsUdpId disabled]
  :log error ("HB DNS GUARD UDP id=" . $hbReadyDnsUdpId . " disabled=" . $hbDnsUdpDisabled . " disabled_type=" . [:typeof $hbDnsUdpDisabled])
}
:if ($hbReadyDnsUdpGuardPass != true) do={
  :log error ("HotBando UDP DNS candidates=" . [:len $hbReadyDnsUdpCandidates] . " static_valid=" . [:len $hbReadyDnsUdpStaticCandidates])
  :log error ("HotBando UDP DNS exact_matches=" . [:len $hbReadyDnsUdp] . " enabled=" . $hbReadyDnsUdpEnabled)
  :local hbDiagUdpComment [/ip firewall nat find where comment="HotBando dns"]
  :local hbDiagUdpProtocol [/ip firewall nat find where comment="HotBando dns" and protocol="udp"]
  :local hbDiagUdpStatic [/ip firewall nat find where comment="HotBando dns" and protocol="udp" and dynamic=no]
  :local hbDiagUdpValid [/ip firewall nat find where comment="HotBando dns" and protocol="udp" and invalid=no]
  :local hbDiagUdpStaticValid [/ip firewall nat find where comment="HotBando dns" and protocol="udp" and dynamic=no and invalid=no]
  :local hbDiagUdpManual [/ip firewall nat find where comment="HotBando dns" and chain="dstnat" and action="redirect" and protocol="udp" and dst-port="53" and in-interface="bridge-hotbando" and to-ports="53"]
  :local hbDiagUdpManualStatic [/ip firewall nat find where comment="HotBando dns" and chain="dstnat" and action="redirect" and protocol="udp" and dst-port="53" and in-interface="bridge-hotbando" and to-ports="53" and dynamic=no]
  :local hbDiagUdpManualValid [/ip firewall nat find where comment="HotBando dns" and chain="dstnat" and action="redirect" and protocol="udp" and dst-port="53" and in-interface="bridge-hotbando" and to-ports="53" and invalid=no]
  :local hbDiagUdpManualStaticValid [/ip firewall nat find where comment="HotBando dns" and chain="dstnat" and action="redirect" and protocol="udp" and dst-port="53" and in-interface="bridge-hotbando" and to-ports="53" and dynamic=no and invalid=no]
  :log error ("HB DNS DIAG UDP counts comment=" . [:len $hbDiagUdpComment] . " protocol=" . [:len $hbDiagUdpProtocol] . " static=" . [:len $hbDiagUdpStatic])
  :log error ("HB DNS DIAG UDP valid=" . [:len $hbDiagUdpValid] . " static_valid=" . [:len $hbDiagUdpStaticValid] . " manual=" . [:len $hbDiagUdpManual])
  :log error ("HB DNS DIAG UDP manual_static=" . [:len $hbDiagUdpManualStatic] . " manual_valid=" . [:len $hbDiagUdpManualValid] . " manual_static_valid=" . [:len $hbDiagUdpManualStaticValid])
  :foreach hbDnsUdpCandidate in=$hbReadyDnsUdpCandidates do={
    :log error ("HB DNS DIAG UDP id=" . $hbDnsUdpCandidate . " comment=" . [/ip firewall nat get $hbDnsUdpCandidate comment] . " protocol=" . [/ip firewall nat get $hbDnsUdpCandidate protocol])
    :log error ("HB DNS DIAG UDP chain=" . [/ip firewall nat get $hbDnsUdpCandidate chain] . " dst-port=" . [/ip firewall nat get $hbDnsUdpCandidate dst-port] . " in-interface=" . [/ip firewall nat get $hbDnsUdpCandidate in-interface])
    :log error ("HB DNS DIAG UDP action=" . [/ip firewall nat get $hbDnsUdpCandidate action] . " to-ports=" . [/ip firewall nat get $hbDnsUdpCandidate to-ports])
    :log error ("HB DNS DIAG UDP dynamic=" . [/ip firewall nat get $hbDnsUdpCandidate dynamic] . " invalid=" . [/ip firewall nat get $hbDnsUdpCandidate invalid])
    :local hbDnsUdpCandidateDisabled [/ip firewall nat get $hbDnsUdpCandidate disabled]
    :log error ("HB DNS DIAG UDP disabled=" . $hbDnsUdpCandidateDisabled)
  }
  :error "Radio migration blocked: UDP DNS redirect is not ready; wlan ports were not moved"
}
:if ([:len $hbReadyDnsTcp] != 1 or $hbReadyDnsTcpEnabled != true) do={ :error "Radio migration blocked: TCP DNS redirect missing" }
:if ([:len $hbReadyRadius] != 1) do={ :error "Radio migration blocked: HotBando RADIUS client is not ready; wlan ports were not moved" }
:if ($hbReadyUsesRadius != true) do={ :error "Radio migration blocked: HS RADIUS disabled" }
:if ([:len $hbReadyDnsUdpInput] != 1) do={ :error "Radio migration blocked: UDP DNS input missing" }
:if ([:len $hbReadyDnsTcpInput] != 1) do={ :error "Radio migration blocked: TCP DNS input missing" }
:if ([:len $hbReadyDhcpInput] != 1 or [:len $hbReadyHttpInput] != 1) do={ :error "Radio migration blocked: DHCP/HS input missing" }
:local hbReadyDefaultRoutes [/ip route find where dst-address="0.0.0.0/0"]
:local hbHasReadyDefaultRoute false
:foreach hbReadyRoute in=$hbReadyDefaultRoutes do={ :if ([/ip route get $hbReadyRoute disabled] = false and [/ip route get $hbReadyRoute active] = true) do={ :set hbHasReadyDefaultRoute true } }
:if ($hbHasReadyDefaultRoute = false) do={ :error "HotBando radio migration blocked: active WAN default route disappeared; wlan ports were not moved" }

:local hbBridgeMigrationErrors 0
:local hbMovedRadios ""
:local hbAddedRadios ""
:if ($hbHasLegacyWirelessMenu) do={
  :foreach w in=[/interface wireless find] do={
    :local hbRadioName [/interface wireless get $w name]
    :local rp [/interface bridge port find where interface=$hbRadioName]
    :if ([:len $rp] > 1) do={
      :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1)
      :log error ("HB radio " . $hbRadioName . " dup br-port; left unchanged")
    } else={
      :if ([:len $rp] = 0) do={
        :onerror e1 in={ /interface bridge port add bridge="bridge-hotbando" interface=$hbRadioName comment="HotBando wireless port" } do={
          :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1)
          :log error ("HB radio " . $hbRadioName . " bridge add failed: " . $e1)
        }
        :if ([:len [/interface bridge port find where interface=$hbRadioName and bridge="bridge-hotbando" and comment="HotBando wireless port"]] = 1) do={ :set hbAddedRadios ($hbAddedRadios . "," . $hbRadioName) }
      } else={
        :local hbRadioPort [:pick $rp 0]
        :local hbPortBridge [/interface bridge port get $hbRadioPort bridge]
        :local hbPortComment [/interface bridge port get $hbRadioPort comment]
        :if ($hbPortBridge = "bridge" and $hbPortComment = "defconf") do={
          :onerror hbRadioBridgeMoveError in={ /interface bridge port set $hbRadioPort bridge="bridge-hotbando" comment="HotBando wireless port" } do={
            :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1)
            :log error ("HotBando radio " . $hbRadioName . " bridge migration failed: " . $hbRadioBridgeMoveError)
          }
          :if ([:len [/interface bridge port find where interface=$hbRadioName and bridge="bridge-hotbando" and comment="HotBando wireless port"]] = 1) do={ :set hbMovedRadios ($hbMovedRadios . "," . $hbRadioName) }
        } else={
          :if ($hbPortBridge != "bridge-hotbando" or $hbPortComment != "HotBando wireless port") do={
            :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1)
            :log error ("HB radio " . $hbRadioName . " unowned br-port; left unchanged")
          }
        }
      }
    }
    :local pa [/interface bridge port find where interface=$hbRadioName]
    :if ([:len $pa] != 1) do={
      :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1)
      :log error ("HB radio " . $hbRadioName . " post br-port count=" . [:len $pa])
    } else={
      :local p1 [:pick $pa 0]
      :if ([/interface bridge port get $p1 bridge] != "bridge-hotbando" or [/interface bridge port get $p1 comment] != "HotBando wireless port") do={
        :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1)
        :log error ("HB radio " . $hbRadioName . " post br check failed")
      }
    }
    :if ([/interface wireless get $w running] != true) do={
      :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1)
      :log error ("HB radio " . $hbRadioName . " not running post-move")
    }
  }
}
${isRb2011LegacyWireless ? '' : `:if ($hbHasWifiWirelessMenu) do={
  :foreach w in=[/interface wifi find] do={
    :local rn [/interface wifi get $w name]
    :local rp [/interface bridge port find where interface=$rn]
    :if ([:len $rp] > 1) do={
      :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1)
      :log error ("HB wifi " . $rn . " dup br-port; left unchanged")
    } else={
      :if ([:len $rp] = 0) do={
        :onerror e1 in={ /interface bridge port add bridge="bridge-hotbando" interface=$rn comment="HotBando wireless port" } do={
          :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1)
          :log error ("HB wifi " . $rn . " bridge add failed: " . $e1)
        }
        :if ([:len [/interface bridge port find where interface=$rn and bridge="bridge-hotbando" and comment="HotBando wireless port"]] = 1) do={ :set hbAddedRadios ($hbAddedRadios . "," . $rn) }
      } else={
        :local p0 [:pick $rp 0]
        :local pb [/interface bridge port get $p0 bridge]
        :local pc [/interface bridge port get $p0 comment]
        :if ($pb = "bridge" and $pc = "defconf") do={
          :onerror e2 in={ /interface bridge port set $p0 bridge="bridge-hotbando" comment="HotBando wireless port" } do={
            :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1)
            :log error ("HB wifi " . $rn . " bridge migration failed: " . $e2)
          }
          :if ([:len [/interface bridge port find where interface=$rn and bridge="bridge-hotbando" and comment="HotBando wireless port"]] = 1) do={ :set hbMovedRadios ($hbMovedRadios . "," . $rn) }
        } else={
          :if ($pb != "bridge-hotbando" or $pc != "HotBando wireless port") do={
            :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1)
            :log error ("HB wifi " . $rn . " unowned br-port; left unchanged")
          }
        }
      }
    }
    :local pa [/interface bridge port find where interface=$rn]
    :if ([:len $pa] != 1) do={
      :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1)
      :log error ("HB wifi " . $rn . " post br-port count=" . [:len $pa])
    } else={
      :local p1 [:pick $pa 0]
      :if ([/interface bridge port get $p1 bridge] != "bridge-hotbando" or [/interface bridge port get $p1 comment] != "HotBando wireless port") do={
        :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1)
        :log error ("HB wifi " . $rn . " post br check failed")
      }
    }
    :if ([/interface wifi get $w running] != true) do={
      :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1)
      :log error ("HB wifi " . $rn . " not running post-move")
    }
  }
}`}
:if ($wirelessCount = 0) do={
  :log info "HotBando post-migration check: no wireless radio present; bridge-hotbando ready for external AP"
}
:local hbFinalWg [/interface wireguard find where name="wg-hotbando" and disabled=no]
:local hbFinalWgPeer [/interface wireguard peers find where interface="wg-hotbando" and public-key="${wireguard.serverPublicKey}"]
:if ([:len $hbFinalWg] != 1) do={ :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1); :log error "HotBando post-check: WireGuard interface missing or disabled" }
:if ([:len $hbFinalWgPeer] != 1) do={ :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1); :log error "HotBando post-check: WireGuard server peer missing" }
:local hbFinalBridge [/interface bridge find where name="bridge-hotbando" and comment="HotBando hotspot bridge" and disabled=no]
:local hbFinalAddress [/ip address find where interface="bridge-hotbando" and address="${HOTSPOT_IP}/${hotspotPrefixLen}" and comment="HotBando hotspot gateway"]
:local hbFinalPool [/ip pool find where name="hotbando-pool" and comment="HotBando client pool" and ranges="${hotspotNetPrefix}.100-${hotspotNetPrefix}.200"]
:local hbFinalDhcp [/ip dhcp-server find where name="hotbando-dhcp" and interface="bridge-hotbando" and address-pool="hotbando-pool" and disabled=no and comment="HotBando DHCP"]
:local hbFinalDhcpNetwork [/ip dhcp-server network find where address="${hotspotCidr}" and gateway="${HOTSPOT_IP}" and dns-server="${HOTSPOT_IP}"]
:local hbFinalProfile [/ip hotspot profile find where name="hotbando-profile"]
:local hbFinalHotspot [/ip hotspot find where name="hotbando-server" and interface="bridge-hotbando" and address-pool="hotbando-pool" and profile="hotbando-profile" and disabled=no]
:local hbFinalMasquerade [/ip firewall nat find where comment="HotBando masquerade" and chain="srcnat" and src-address="${hotspotCidr}" and action="masquerade"]
:local hbFinalDnsUdp [/ip firewall nat find where ${routerOsWhere(HOTSPOT_DNS_UDP_REDIRECT_MATCH)}]
:local hbFinalDnsTcp [/ip firewall nat find where comment="HotBando dns" and chain="dstnat" and protocol="tcp" and dst-port="53" and in-interface="bridge-hotbando" and action="redirect" and to-ports="53" and dynamic=no and invalid=no]
:local hbFinalDnsUdpEnabled false
:if ([:len $hbFinalDnsUdp] = 1) do={
  :foreach hbFinalDnsUdpId in=$hbFinalDnsUdp do={
    :local hbFinalDnsUdpDisabled [/ip firewall nat get $hbFinalDnsUdpId disabled]
    :if ($hbFinalDnsUdpDisabled = false) do={ :set hbFinalDnsUdpEnabled true }
  }
}
:local hbFinalDnsTcpEnabled false
:if ([:len $hbFinalDnsTcp] = 1) do={
  :foreach hbFinalDnsTcpId in=$hbFinalDnsTcp do={
    :local hbFinalDnsTcpDisabled [/ip firewall nat get $hbFinalDnsTcpId disabled]
    :if ($hbFinalDnsTcpDisabled = false) do={ :set hbFinalDnsTcpEnabled true }
  }
}
:local hbFinalDnsUdpInput [/ip firewall filter find where comment="HotBando DNS" and chain="input" and protocol="udp" and dst-port="53" and in-interface="bridge-hotbando" and action="accept"]
:local hbFinalDnsTcpInput [/ip firewall filter find where comment="HotBando DNS" and chain="input" and protocol="tcp" and dst-port="53" and in-interface="bridge-hotbando" and action="accept"]
:local hbFinalDhcpInput [/ip firewall filter find where comment="HotBando DHCP" and chain="input" and dynamic=no]
:local hbFinalHttpInput [/ip firewall filter find where comment="HotBando HotSpot input" and chain="input" and dynamic=no]
:local hbFinalRadius [/radius find where comment="HotBando FreeRADIUS" and address="${wireguardService.serverIp}" and service="hotspot" and authentication-port="1812" and accounting-port="1813"]
:if ([:len $hbFinalBridge] != 1) do={ :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1); :log error "HB post: bridge failed" }
:if ([:len $hbFinalAddress] != 1) do={ :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1); :log error "HB post: IP failed" }
:if ([:len $hbFinalPool] != 1) do={ :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1); :log error "HB post: pool failed" }
:if ([:len $hbFinalDhcp] != 1) do={ :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1); :log error "HotBando post-check: DHCP server missing, disabled, or conflicting" }
:if ([:len $hbFinalDhcpNetwork] != 1) do={ :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1); :log error "HB post: DHCP net failed" }
:if ([:len $hbFinalProfile] != 1) do={ :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1); :log error "HB post: HS profile failed" }
:if ([:len $hbFinalHotspot] != 1) do={ :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1); :log error "HB post: HS server failed" }
:if ([:len $hbFinalMasquerade] != 1) do={ :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1); :log error "HB post: masquerade failed" }
:if ([:len $hbFinalDnsUdp] != 1 or [:len $hbFinalDnsTcp] != 1) do={
  :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1)
  :log error "HB post: DNS redirect failed"
}
:if ($hbFinalDnsUdpEnabled != true or $hbFinalDnsTcpEnabled != true) do={
  :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1)
  :log error "HB post: DNS redirect disabled"
}
:if ([:len $hbFinalDnsUdpInput] != 1 or [:len $hbFinalDnsTcpInput] != 1) do={ :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1); :log error "HB post: DNS input failed" }
:if ([:len $hbFinalDhcpInput] != 1 or [:len $hbFinalHttpInput] != 1) do={ :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1); :log error "HB post: DHCP/HS input failed" }
:if ([:len $hbFinalRadius] != 1) do={ :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1); :log error "HB post: RADIUS failed" }
:local hbFinalUsesRadius false
:if ([:len $hbFinalProfile] = 1) do={ :set hbFinalUsesRadius [/ip hotspot profile get $hbFinalProfile use-radius] }
:if ($hbFinalUsesRadius != true) do={ :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1); :log error "HotBando post-check: HotSpot profile is not using RADIUS" }
:if ([/ip dns get allow-remote-requests] != true) do={ :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1); :log error "HotBando post-check: router DNS requests are disabled" }
:local hbFinalDefaultRoutes [/ip route find where dst-address="0.0.0.0/0"]
:local hbHasFinalDefaultRoute false
:foreach hbFinalRoute in=$hbFinalDefaultRoutes do={ :if ([/ip route get $hbFinalRoute disabled] = false and [/ip route get $hbFinalRoute active] = true) do={ :set hbHasFinalDefaultRoute true } }
:if ($hbHasFinalDefaultRoute = false) do={ :set hbBridgeMigrationErrors ($hbBridgeMigrationErrors + 1); :log error "HotBando post-check: active WAN route missing" }

# If a post-check fails, restore only ports this run moved from the known
# RouterOS default bridge or added where no prior bridge-port existed.
:if ($hbBridgeMigrationErrors > 0) do={
  :foreach hbRadioName in=[:toarray $hbMovedRadios] do={
    :if ([:len $hbRadioName] > 0) do={
      :local hbRollbackPort [/interface bridge port find where interface=$hbRadioName and bridge="bridge-hotbando" and comment="HotBando wireless port"]
      :if ([:len $hbRollbackPort] = 1) do={ :do { /interface bridge port set $hbRollbackPort bridge="bridge" comment="defconf" } on-error={ :log error ("HotBando bridge rollback failed for migrated radio " . $hbRadioName) } }
    }
  }
  :foreach hbRadioName in=[:toarray $hbAddedRadios] do={
    :if ([:len $hbRadioName] > 0) do={
      :local hbRollbackPort [/interface bridge port find where interface=$hbRadioName and bridge="bridge-hotbando" and comment="HotBando wireless port"]
      :if ([:len $hbRollbackPort] = 1) do={ :do { /interface bridge port remove $hbRollbackPort } on-error={ :log error ("HotBando bridge rollback failed for added radio " . $hbRadioName) } }
    }
  }
  :error ("HotBando provisioning readiness failed after wireless migration: " . $hbBridgeMigrationErrors . " issue(s)")
}
`;

    const wifiPackageSetup = isRb2011LegacyWireless ? '' : `
# RouterOS 7 / wifi package (wifi1, wifi2, ... — hAP ax, cAP ax, etc.)
:if ($hbHasWifiWirelessMenu) do={
 :onerror hbWifiRadioEnumerationError in={
  :foreach w in=[/interface wifi find] do={
    :local hbRadioName [/interface wifi get $w name]
    :local hbRadioErrorCountBeforeSettings $hbRadioConfigurationErrors
    :onerror hbWifiSettingsError in={ /interface wifi set $w disabled=no ssid="${sanitize(ssid)}" } do={
      :onerror hbWifiConfigSsidError in={ /interface wifi set $w disabled=no configuration.ssid="${sanitize(ssid)}" } do={
        :set hbRadioConfigurationErrors ($hbRadioConfigurationErrors + 1)
        :log error ("HotBando Wi-Fi radio " . $hbRadioName . " settings failed: " . $hbWifiConfigSsidError)
      }
    }
    :set wirelessCount ($wirelessCount + 1)
  }
 } do={
   :set hbRadioConfigurationErrors ($hbRadioConfigurationErrors + 1)
   :log error ("HotBando Wi-Fi radio enumeration failed: " . $hbWifiRadioEnumerationError)
 }
}
`;

    const legacyPollPreflight = isRb2011LegacyWireless ? `
:local hbExistingPoll [/system scheduler find where name="hotbando-poll"]
:if ([:len $hbExistingPoll] > 1) do={ :error "Multiple hotbando-poll schedulers exist" }
:local hbLegacyPollUpgradeId ""
:local hbLegacyPollUpgradeEvent ""
:local hbLegacyIdentity ":local hbRouterId \\\"${sanitize(routerID)}\\\""
:local hbLegacyStatusEndpoint "${PUBLIC_BASE_URL}/api/zero-touch/provision/status"
:local hbLegacyProvisionEndpoint "${PUBLIC_BASE_URL}/api/zero-touch/provision\\\""
:local hbLegacyPollCredential ":local hbPollToken \\\"${sanitize(credentials.pollToken || '')}\\\""
:local hbLegacyPollCandidate [/system scheduler find where name="hotbando-poll-next"]
:if ([:len $hbLegacyPollCandidate] > 1) do={ :error "Duplicate poll upgrade candidates" }
:if ([:len $hbLegacyPollCandidate] = 1 and [/system scheduler get $hbLegacyPollCandidate comment] != "HotBando poll upgrade candidate v1") do={ :error "Unowned hotbando-poll-next" }
:if ([:len $hbExistingPoll] = 1) do={
  :local hbPollComment [/system scheduler get $hbExistingPoll comment]
  :if ($hbPollComment != "HotBando poll v3") do={
    :local hbLegacyPollEvent [/system scheduler get $hbExistingPoll on-event]
    :local hbLegacyPollInterval [/system scheduler get $hbExistingPoll interval]
    :local hbLegacyPollDisabled [/system scheduler get $hbExistingPoll disabled]
    :if ($hbPollComment != "") do={ :error "Conflicting poll ownership comment" }
    :if ($hbLegacyPollInterval != "2m" or $hbLegacyPollDisabled != false) do={ :error "Unrecognized legacy poll settings" }
    :if (([:typeof [:find $hbLegacyPollEvent $hbLegacyIdentity]] = "nil") or ([:typeof [:find $hbLegacyPollEvent $hbLegacyStatusEndpoint]] = "nil") or ([:typeof [:find $hbLegacyPollEvent $hbLegacyProvisionEndpoint]] = "nil") or ([:typeof [:find $hbLegacyPollEvent $hbLegacyPollCredential]] = "nil") or ([:typeof [:find $hbLegacyPollEvent "check-certificate=yes"]] = "nil") or ([:typeof [:find $hbLegacyPollEvent "# HOTBANDO-PROVISION-READY-V1"]] = "nil") or ([:typeof [:find $hbLegacyPollEvent "# HOTBANDO-PROVISION-V1"]] = "nil") or ([:typeof [:find $hbLegacyPollEvent "/import file-name="]] = "nil")) do={ :error "Legacy poll structure mismatch" }
    :if ([:len $hbLegacyPollCandidate] = 1 and [/system scheduler get $hbLegacyPollCandidate on-event] != $hbLegacyPollEvent) do={ :error "Poll candidate event mismatch" }
    :set hbLegacyPollUpgradeId $hbExistingPoll
    :set hbLegacyPollUpgradeEvent $hbLegacyPollEvent
  }
}
` : `
:local hbForeignPoll [/system scheduler find where name="hotbando-poll" and comment!="HotBando poll v3"]
:if ([:len $hbForeignPoll] > 0) do={ :error "hotbando-poll exists without verified HotBando ownership" }
`;

    const legacyPollUpgrade = isRb2011LegacyWireless ? `
:if ([:len $hbLegacyPollUpgradeId] > 0) do={
  :local hbLegacyPollRetired [/system scheduler find where name="hotbando-poll-legacy"]
  :if ([:len $hbLegacyPollRetired] > 0) do={ :error "Legacy rollback scheduler name is occupied" }
  :local hbPollUpgradeCandidate [/system scheduler find where name="hotbando-poll-next"]
  :if ([:len $hbPollUpgradeCandidate] = 0) do={
    /system scheduler add name="hotbando-poll-next" interval=2m start-time=startup disabled=yes on-event=$hbLegacyPollUpgradeEvent comment="HotBando poll upgrade candidate v1"
    :set hbPollUpgradeCandidate [/system scheduler find where name="hotbando-poll-next" and comment="HotBando poll upgrade candidate v1"]
  }
  :if ([:len $hbPollUpgradeCandidate] != 1) do={ :error "Poll replacement was not created uniquely; old poller preserved" }
  :local hbCandidateEvent [/system scheduler get $hbPollUpgradeCandidate on-event]
  :if (([/system scheduler get $hbPollUpgradeCandidate disabled] != true) or ($hbCandidateEvent != $hbLegacyPollUpgradeEvent)) do={ :error "Poll replacement validation failed; old poller preserved" }
  /file add name="hotbando-config-applied.txt" contents="# HOTBANDO-CONFIG-APPLIED-V1"
  :local hbPollUpgradeTransferError ""
  :onerror hbPollUpgradeTransferError in={
    /system scheduler set numbers=$hbLegacyPollUpgradeId name="hotbando-poll-legacy" comment="HotBando poll legacy rollback v1" disabled=yes
    /system scheduler set numbers=$hbPollUpgradeCandidate name="hotbando-poll" comment="HotBando poll v3" disabled=no
    :local hbCanonicalPoll [/system scheduler find where name="hotbando-poll"]
    :if (([:len $hbCanonicalPoll] != 1) or ($hbCanonicalPoll != $hbPollUpgradeCandidate) or ([/system scheduler get $hbPollUpgradeCandidate comment] != "HotBando poll v3") or ([/system scheduler get $hbPollUpgradeCandidate disabled] != false) or ([/system scheduler get $hbPollUpgradeCandidate on-event] != $hbLegacyPollUpgradeEvent)) do={ :error "Canonical poller verification failed" }
    /system scheduler remove numbers=$hbLegacyPollUpgradeId
  } do={}
  :if ([:len $hbPollUpgradeTransferError] > 0) do={
    :local hbPollUpgradeRollbackError ""
    :onerror hbPollUpgradeRollbackError in={
      /system scheduler set numbers=$hbPollUpgradeCandidate name="hotbando-poll-next" comment="HotBando poll upgrade candidate v1" disabled=yes
      /system scheduler set numbers=$hbLegacyPollUpgradeId name="hotbando-poll" comment="" disabled=no
      /file remove [find name="hotbando-config-applied.txt"]
    } do={}
    :if ([:len $hbPollUpgradeRollbackError] = 0) do={ :error ("Poller transfer failed; old poller restored: " . $hbPollUpgradeTransferError) }
    :error ("Poller transfer failed and rollback needs inspection; transfer=" . $hbPollUpgradeTransferError . " rollback=" . $hbPollUpgradeRollbackError)
  }
  :log info "HotBando verified legacy poller upgraded; canonical poller active"
}
` : '';

    return `
# ============================================================================
# HotBando Router Auto-Provisioning Script  (generated by server)
:log info "HB_PROVISION_DIAG cleanup-trace-v1"
# Router: ${routerID}  — ${router.router_name}
# WireGuard IP: ${assignedIp}
# Do NOT edit manually. Generated at: ${new Date().toISOString()}
# ============================================================================

# The full HotBando tunnel depends on RouterOS WireGuard, available in v7+.
:local hbRouterOsVersion [/system resource get version]
:if ([:pick $hbRouterOsVersion 0 1] != "7") do={ :error "HotBando provisioning requires RouterOS 7 or newer; no configuration was changed" }

# Fresh RouterOS installs may ship with built-in CA anchors untrusted. Enable
# them before any HTTPS fetch in this provisioning script.
/certificate settings set builtin-trust-anchors=trusted

# HotBando does not guess or overwrite operator WAN addressing. Stop before
# changing the router unless an IPv4 default route exists and is active.
# Configure WAN addressing/routing first; HotBando never guesses WAN values.
:local hbDefaultRoutes [/ip route find where dst-address="0.0.0.0/0"]
:if ([:len $hbDefaultRoutes] = 0) do={ :error "HotBando setup requires an existing WAN/default route" }
:local hbHasActiveDefaultRoute false
:foreach hbDefaultRoute in=$hbDefaultRoutes do={
  :if ([/ip route get $hbDefaultRoute disabled] = false and [/ip route get $hbDefaultRoute active] = true) do={ :set hbHasActiveDefaultRoute true }
}
:if ($hbHasActiveDefaultRoute = false) do={ :error "HotBando setup requires an active WAN/default route" }

# Preflight conflicts before the first configuration change. The one supported
# migration is moving a legacy physical WLAN port from the RouterOS default
# bridge only when its bridge-port comment is exactly "defconf". Ethernet/LAN
# ports remain in place. Other operator-owned bridge memberships are untouched.
:local hbExistingBridge [/interface bridge find where name="bridge-hotbando"]
:if ([:len $hbExistingBridge] > 1) do={ :error "Multiple bridge-hotbando resources exist" }
:if ([:len $hbExistingBridge] > 0) do={
  :if ([/interface bridge get $hbExistingBridge comment] != "HotBando hotspot bridge") do={ :error "bridge-hotbando exists without verified HotBando ownership" }
}
:local hbBrConf false
:local hbBrDet ""
:local hbHasLegacyWirelessMenu true
:onerror hbLegacyBridgeInspectionError in={
:foreach w in=[/interface wireless find] do={
  :local rn [/interface wireless get $w name]
  :local rp [/interface bridge port find where interface=$rn]
  :if ([:len $rp] > 1) do={
    :set hbBrConf true
    :set hbBrDet ($hbBrDet . " " . $rn . " dup br-port")
  }
  :foreach p in=$rp do={
    :local pb [/interface bridge port get $p bridge]
    :local pc [/interface bridge port get $p comment]
    :if ($pb = "bridge-hotbando") do={
      :if ($pc != "HotBando wireless port") do={
        :set hbBrConf true
        :set hbBrDet ($hbBrDet . " " . $rn . " unowned br-hb")
      }
    } else={
      :if ($pb != "bridge" or $pc != "defconf") do={
        :set hbBrConf true
        :set hbBrDet ($hbBrDet . " " . $rn . "=" . $pb . " (unowned)")
      }
    }
  }
  }
} do={
  :if ([:typeof [:find $hbLegacyBridgeInspectionError "bad command name"]] != "nil") do={
    :set hbHasLegacyWirelessMenu false
    :log info "HotBando legacy wireless package is not installed; skipped its bridge preflight"
  } else={
    :set hbBrConf true
    :set hbBrDet ($hbBrDet . " legacy wireless bridge inspection failed: " . $hbLegacyBridgeInspectionError)
  }
}
:local hbHasWifiWirelessMenu true
:onerror hbWifiBridgeInspectionError in={
:foreach w in=[/interface wifi find] do={
  :local rn [/interface wifi get $w name]
  :local rp [/interface bridge port find where interface=$rn]
  :if ([:len $rp] > 1) do={
    :set hbBrConf true
    :set hbBrDet ($hbBrDet . " " . $rn . " dup br-port")
  }
  :foreach p in=$rp do={
    :local pb [/interface bridge port get $p bridge]
    :local pc [/interface bridge port get $p comment]
    :if ($pb = "bridge-hotbando") do={
      :if ($pc != "HotBando wireless port") do={
        :set hbBrConf true
        :set hbBrDet ($hbBrDet . " " . $rn . " unowned br-hb")
      }
    } else={
      :if ($pb != "bridge" or $pc != "defconf") do={
        :set hbBrConf true
        :set hbBrDet ($hbBrDet . " " . $rn . "=" . $pb . " (unowned)")
      }
    }
  }
  }
} do={
  :if ([:typeof [:find $hbWifiBridgeInspectionError "bad command name"]] != "nil") do={
    :set hbHasWifiWirelessMenu false
    :log info "HotBando Wi-Fi package is not installed; skipped its bridge preflight"
  } else={
    :set hbBrConf true
    :set hbBrDet ($hbBrDet . " wifi bridge inspection failed: " . $hbWifiBridgeInspectionError)
  }
}
:if ($hbBrConf = true) do={ :error ("Wireless interface bridge ownership conflict:" . $hbBrDet . "; left unchanged") }
:if ($hbHasLegacyWirelessMenu) do={ :foreach w in=[/interface wireless find] do={
  :local rn [/interface wireless get $w name]
  :local op [/interface bridge port find where interface=$rn and bridge="bridge-hotbando"]
  :if ([:len $op] > 1) do={ :error ("Dup HB br-port: " . $rn) }
  :if ([:len $op] = 1 and [/interface bridge port get $op comment] != "HotBando wireless port") do={ :error ("Unowned HB br-port: " . $rn) }
} }
:local hbForeignHotspotAddresses [/ip address find where interface="bridge-hotbando" and comment!="HotBando hotspot gateway"]
:if ([:len $hbForeignHotspotAddresses] > 0) do={ :error "bridge-hotbando has an address not owned by HotBando; refusing to remove it" }
:local hbExistingWireGuard [/interface wireguard find where name="wg-hotbando"]
:if ([:len $hbExistingWireGuard] > 1) do={ :error "Multiple wg-hotbando interfaces exist" }
:if ([:len $hbExistingWireGuard] > 0) do={
  :if ([/interface wireguard get $hbExistingWireGuard comment] != "HotBando WG interface" and [/interface wireguard get $hbExistingWireGuard public-key] != "${wireguard.routerPublicKey}") do={ :error "wg-hotbando exists without verified HotBando ownership" }
}
:local hbExistingPool [/ip pool find where name="hotbando-pool"]
:if ([:len $hbExistingPool] > 1) do={ :error "Multiple hotbando-pool resources exist" }
:local hbForeignPool [/ip pool find where name="hotbando-pool" and comment!="HotBando client pool"]
:if ([:len $hbForeignPool] > 0) do={ :error "hotbando-pool exists without verified HotBando ownership" }
:local hbExistingDhcp [/ip dhcp-server find where name="hotbando-dhcp"]
:if ([:len $hbExistingDhcp] > 1) do={ :error "Multiple hotbando-dhcp resources exist" }
:local hbForeignDhcp [/ip dhcp-server find where name="hotbando-dhcp" and comment!="HotBando DHCP"]
:if ([:len $hbForeignDhcp] > 0) do={ :error "hotbando-dhcp exists without verified HotBando ownership" }
:local hbExistingProfile [/ip hotspot profile find where name="hotbando-profile"]
:if ([:len $hbExistingProfile] > 1) do={ :error "Multiple hotbando-profile resources exist" }
:local hbExistingHotspot [/ip hotspot find where name="hotbando-server"]
:if ([:len $hbExistingHotspot] > 1) do={ :error "Multiple hotbando-server resources exist" }
:if ([:len $hbExistingHotspot] = 1) do={
  :if ([/ip hotspot get $hbExistingHotspot interface] != "bridge-hotbando" or [/ip hotspot get $hbExistingHotspot address-pool] != "hotbando-pool" or [/ip hotspot get $hbExistingHotspot profile] != "hotbando-profile") do={ :error "hotbando-server name exists with conflicting interface, pool, or profile; left unchanged" }
}
:if ([:len $hbExistingProfile] = 1 and [:len $hbExistingHotspot] != 1) do={
  :error "hotbando-profile exists without the matching HotBando server; left unchanged"
}
:if ([:len $hbExistingProfile] = 1) do={ :foreach hbServer in=[/ip hotspot find where profile="hotbando-profile"] do={
  :if ($hbServer != $hbExistingHotspot) do={ :error "hotbando-profile is shared with another hotspot server; left unchanged" }
} }
:if ([:len $hbExistingPool] = 1) do={ :foreach hbServer in=[/ip dhcp-server find where address-pool="hotbando-pool"] do={
  :if ($hbServer != $hbExistingDhcp) do={ :error "hotbando-pool is shared with another DHCP server; left unchanged" }
} }
:local hbExistingDhcpNetwork [/ip dhcp-server network find where address="${hotspotCidr}"]
:if ([:len $hbExistingDhcpNetwork] > 1) do={ :error "Multiple DHCP networks match the HotBando subnet" }
:local hbForeignDhcpGateway [/ip dhcp-server network find where address="${hotspotCidr}" and gateway!="${HOTSPOT_IP}"]
:local hbForeignDhcpDns [/ip dhcp-server network find where address="${hotspotCidr}" and dns-server!="${HOTSPOT_IP}"]
:if ([:len $hbForeignDhcpGateway] > 0 or [:len $hbForeignDhcpDns] > 0) do={ :error "The existing DHCP network for this subnet conflicts with HotBando; it was left unchanged" }
:local hbFP [/ip hotspot user profile find where name="hotbando-free"]
:local hbPP [/ip hotspot user profile find where name="hotbando-paid"]
:local hbVP [/ip hotspot user profile find where name="hotbando-vip"]
:if ([:len $hbFP] > 1 or [:len $hbPP] > 1 or [:len $hbVP] > 1) do={ :error "Dup HB user profiles" }
 :if ([:len $hbFP] = 1) do={
  :local hbFU [/ip hotspot user find where profile="hotbando-free"]
  :local hbFM false
  :if ([/ip hotspot user profile get $hbFP rate-limit] != "3M/3M 512K/512K 2000/2000") do={ :set hbFM true }
  :if ([/ip hotspot user profile get $hbFP idle-timeout] != "30m") do={ :set hbFM true }
  :if ([/ip hotspot user profile get $hbFP session-timeout] != "2h") do={ :set hbFM true }
  :if ($hbFM = true and [:len $hbFU] > 0) do={ :error "hotbando-free conflicts while assigned to users; left unchanged" }
}
:if ([:len $hbPP] = 1) do={
  :local hbPU [/ip hotspot user find where profile="hotbando-paid"]
  :local hbPM false
  :if ([/ip hotspot user profile get $hbPP rate-limit] != "12M/12M 1M/1M 5000/5000") do={ :set hbPM true }
  :if ([/ip hotspot user profile get $hbPP idle-timeout] != "1h") do={ :set hbPM true }
  :if ([/ip hotspot user profile get $hbPP session-timeout] != "24h") do={ :set hbPM true }
  :if ($hbPM = true and [:len $hbPU] > 0) do={ :error "hotbando-paid conflicts while assigned to users; left unchanged" }
}
:if ([:len $hbVP] = 1) do={
  :local hbVU [/ip hotspot user find where profile="hotbando-vip"]
  :local hbVM false
  :if ([/ip hotspot user profile get $hbVP rate-limit] != "50M/50M 5M/5M 10000/10000") do={ :set hbVM true }
  :if ([/ip hotspot user profile get $hbVP idle-timeout] != "2h") do={ :set hbVM true }
  :if ([/ip hotspot user profile get $hbVP session-timeout] != "168h") do={ :set hbVM true }
  :if ($hbVM = true and [:len $hbVU] > 0) do={ :error "hotbando-vip conflicts while assigned to users; left unchanged" }
}
:local hbExistingHotspotAddress [/ip address find where comment="HotBando hotspot gateway"]
:if ([:len $hbExistingHotspotAddress] > 1) do={ :error "Multiple HotBando hotspot gateway addresses exist" }
:local hbExistingWgAddress [/ip address find where comment="HotBando WG address"]
:if ([:len $hbExistingWgAddress] > 1) do={ :error "Multiple HotBando WireGuard addresses exist" }
:local hbExistingServerPeer [/interface wireguard peers find where interface="wg-hotbando" and public-key="${wireguard.serverPublicKey}"]
:if ([:len $hbExistingServerPeer] > 1) do={ :error "Multiple HotBando server peers exist" }
:local hbExistingRadius [/radius find where comment="HotBando FreeRADIUS"]
:if ([:len $hbExistingRadius] > 1) do={ :error "Multiple HotBando RADIUS entries exist" }
:local hbAppliedMarkerFiles [/file find where name="hotbando-config-applied.txt"]
:if ([:len $hbAppliedMarkerFiles] > 1) do={ :error "Duplicate HotBando applied-config markers exist" }
:if ([:len $hbAppliedMarkerFiles] = 1) do={
  :local hbAppliedMarkerText [/file get $hbAppliedMarkerFiles contents as-string]
  :local hbAppliedMarkerPosition [:find $hbAppliedMarkerText "# HOTBANDO-CONFIG-APPLIED-V1"]
  :if (([:typeof $hbAppliedMarkerPosition] = "nil") or ($hbAppliedMarkerPosition != 0)) do={ :error "hotbando-config-applied.txt exists without verified HotBando ownership; left unchanged" }
}
:local hbForeignWatchdog [/system scheduler find where name="hotbando-watchdog" and comment!="HotBando watchdog"]
:if ([:len $hbForeignWatchdog] > 0) do={ :error "hotbando-watchdog exists without verified HotBando ownership" }
:local hbForeignHeartbeat [/system scheduler find where name="hotbando-heartbeat" and comment!="HotBando heartbeat v3"]
:if ([:len $hbForeignHeartbeat] > 0) do={ :error "hotbando-heartbeat exists without verified HotBando ownership" }
${legacyPollPreflight}
${MIKROTIK_API_PASSWORD ? `:local hbApiGroupCheck [/user group find where name="hotbando-api"]
:if ([:len $hbApiGroupCheck] > 1) do={ :error "Multiple hotbando-api groups exist" }
:if ([:len $hbApiGroupCheck] = 1 and [/user group get $hbApiGroupCheck policy] != "read,api,rest-api") do={ :error "hotbando-api group has unexpected permissions; left unchanged" }
:local hbApiUserCheck [/user find where name="hotbando-api"]
:if ([:len $hbApiUserCheck] > 1) do={ :error "Multiple hotbando-api users exist" }
:if ([:len $hbApiUserCheck] = 1 and [/user get $hbApiUserCheck comment] != "HotBando API (least privilege)") do={ :error "hotbando-api user exists without verified HotBando ownership" }` : ``}
${HOTSPOT_ADMIN_PASSWORD ? `:local hbAdminUserCheck [/ip hotspot user find where name="admin"]
:if ([:len $hbAdminUserCheck] > 1) do={ :error "Multiple hotspot admin users exist" }
:if ([:len $hbAdminUserCheck] = 1 and [/ip hotspot user get $hbAdminUserCheck comment] != "HotBando admin") do={ :error "Hotspot admin user exists without verified HotBando ownership" }` : ``}

# The prior marker was validated as HotBando-owned during preflight. Clear it
# before mutations so a failed retry cannot retain a stale success marker.
:if ([:len $hbAppliedMarkerFiles] = 1) do={ /file remove $hbAppliedMarkerFiles }

# ----------------------------------------------------------------------------
# 0. SYSTEM IDENTITY
# ----------------------------------------------------------------------------
/system identity set name="${sanitize(router.router_name || routerID)}"

# Create dedicated HotBando API user (least privilege).
# Only emitted when MIKROTIK_API_PASSWORD is configured — never a weak default.
${MIKROTIK_API_PASSWORD ? `:local hbApiGroup [/user group find where name="hotbando-api"]
:if ([:len $hbApiGroup] = 0) do={ /user group add name="hotbando-api" policy=read,api,rest-api skin=default }
:local hbApiUser [/user find where name="hotbando-api"]
:if ([:len $hbApiUser] = 0) do={
  /user add name="hotbando-api" group="hotbando-api" password="${sanitize(MIKROTIK_API_PASSWORD)}" comment="HotBando API (least privilege)"
} else={ /user set $hbApiUser group="hotbando-api" password="${sanitize(MIKROTIK_API_PASSWORD)}" comment="HotBando API (least privilege)" }` : `# HotBando API user not created: MIKROTIK_API_PASSWORD is not configured`}

# ----------------------------------------------------------------------------
# 1. INTERFACE DETECTION
#    WAN   = ether1 (uplink to modem)
#    HOTSPOT = dedicated bridge containing every wireless radio (2.4 & 5 GHz)
# ----------------------------------------------------------------------------
# Detect active WAN default-route interface instead of hardcoding ether1;
# preserve existing WAN links and fallback safely to ether1 if indeterminate.
:global wanIface "ether1"
:foreach hbWanRoute in=[/ip route find where dst-address="0.0.0.0/0" and disabled=no and active=yes] do={
  :local hbWanGwIface ""
  :do { :set hbWanGwIface [/ip route get $hbWanRoute gateway-status] } on-error={}
  :local hbWanMatchedList false
  :foreach hbListIface in=[/interface list member find where list="WAN"] do={
    :local hbListName [/interface list member get $hbListIface interface]
    :if ([:typeof [:find $hbWanGwIface $hbListName]] != "nil") do={
      :set wanIface $hbListName
      :set hbWanMatchedList true
    }
  }
  :if ($hbWanMatchedList = false) do={
    :local hbIm ""
    :do { :set hbIm [/ip route get $hbWanRoute immediate-gw] } on-error={}
    :local hbPct [:find $hbIm "%"]
    :local hbCand $hbIm
    :if ([:typeof $hbPct] != "nil") do={ :set hbCand [:pick $hbIm ($hbPct + 1) [:len $hbIm]] }
    :if ([:len $hbCand] > 0 and [:len [/interface find where name=$hbCand]] > 0) do={ :set wanIface $hbCand }
  }
}
:global hotspotIface "bridge-hotbando"

# Create the hotspot bridge (never delete it here — removing it detaches radios
# while DHCP/hotspot still reference it, which silently kills the portal).
:if ([:len $hbExistingBridge] = 0) do={ /interface bridge add name=bridge-hotbando disabled=no comment="HotBando hotspot bridge" }

:global wirelessCount 0

# Legacy wireless package (wlan1, wlan2, ...) on RouterOS 7 devices
# that still use it. RouterOS 6 is rejected above because it lacks WireGuard.
:local hbRadioConfigurationErrors 0
:if ($hbHasLegacyWirelessMenu) do={
  :foreach w in=[/interface wireless find] do={
    :local hbRadioName [/interface wireless get $w name]
    :local hbRadioErrorCountBeforeSettings $hbRadioConfigurationErrors
    :onerror hbRadioSettingsError in={ /interface wireless set $w ssid="${sanitize(ssid)}" mode=ap-bridge disabled=no } do={
      :set hbRadioConfigurationErrors ($hbRadioConfigurationErrors + 1)
      :log error ("HotBando radio " . $hbRadioName . " settings failed: " . $hbRadioSettingsError)
    }
    :set wirelessCount ($wirelessCount + 1)
  }
}

${wifiPackageSetup}

:if ($wirelessCount = 0) do={
  :put "WARNING: no wireless radio found. Connect an AP to bridge-hotbando."
}
:if ($hbRadioConfigurationErrors > 0) do={ :error ("HotBando radio provisioning failed for " . $hbRadioConfigurationErrors . " operation(s); inspect the preceding HotBando radio error log entries; setup did not complete") }

:put ("WAN interface: " . $wanIface)
:put ("Hotspot interface: " . $hotspotIface)
:put ("Wireless radios attached: " . $wirelessCount)

# ----------------------------------------------------------------------------
# 2. WIREGUARD TUNNEL TO HOTBANDO SERVER
# ----------------------------------------------------------------------------
:local hbWgIface [/interface wireguard find name="wg-hotbando"]
:if ([:len $hbWgIface] = 0) do={
  /interface wireguard add name="wg-hotbando" listen-port=13231 private-key="${wireguard.routerPrivateKey}" comment="HotBando WG interface"
} else={
  /interface wireguard set $hbWgIface listen-port=13231 private-key="${wireguard.routerPrivateKey}" comment="HotBando WG interface"
}

:local hbServerPeer [/interface wireguard peers find where interface="wg-hotbando" and public-key="${wireguard.serverPublicKey}"]
:if ([:len $hbServerPeer] > 1) do={ :error "Multiple HotBando server peers exist" }
:if ([:len $hbServerPeer] = 0) do={
  /interface wireguard peers add interface="wg-hotbando" public-key="${wireguard.serverPublicKey}" endpoint-address=${SERVER_PUBLIC_HOST} endpoint-port=${wireguardService.listenPort || 51820} allowed-address=${wireguardService.serverIp}/32 persistent-keepalive=25s comment="HotBando WG peer"
} else={
  /interface wireguard peers set $hbServerPeer interface="wg-hotbando" endpoint-address=${SERVER_PUBLIC_HOST} endpoint-port=${wireguardService.listenPort || 51820} allowed-address=${wireguardService.serverIp}/32 persistent-keepalive=25s comment="HotBando WG peer"
}

:local hbWgAddress [/ip address find where comment="HotBando WG address"]
:if ([:len $hbWgAddress] = 0) do={
  /ip address add address=${assignedIp}/32 interface="wg-hotbando" comment="HotBando WG address"
} else={
  :if ([:len $hbWgAddress] > 1) do={ :error "Multiple HotBando WireGuard addresses exist" }
  /ip address set $hbWgAddress address=${assignedIp}/32 interface="wg-hotbando"
}
# Drop the route we own before re-adding: RouterOS allows parallel routes to
# the same dst, so re-provisioning would otherwise accumulate dead entries.
:do { /ip route remove [find dst-address=${wireguardService.serverIp}/32 gateway="wg-hotbando"] } on-error={}
/ip route add dst-address=${wireguardService.serverIp}/32 gateway="wg-hotbando" comment="HotBando WG route"

# Firewall: allow WG tunnel traffic, router input & restrict API to tunnel
/ip firewall filter remove [find comment="HotBando WG input udp"]
/ip firewall filter remove [find comment="HotBando WG input tunnel"]
/ip firewall filter remove [find comment="HotBando WG forward in"]
/ip firewall filter remove [find comment="HotBando WG forward out"]
/ip firewall filter add chain=input protocol=udp dst-port=13231 action=accept place-before=0 comment="HotBando WG input udp"
/ip firewall filter add chain=input in-interface="wg-hotbando" action=accept place-before=0 comment="HotBando WG input tunnel"
/ip firewall filter add chain=forward in-interface="wg-hotbando" action=accept comment="HotBando WG forward in"
/ip firewall filter add chain=forward out-interface="wg-hotbando" action=accept comment="HotBando WG forward out"
:do { /interface list member add list=LAN interface="wg-hotbando" comment="HotBando WG LAN" } on-error={}
:local hbLanNets "${wireguardService.networkCidr}"
:foreach li in=[/interface list member find where list="LAN"] do={
  :local ifn [/interface list member get $li interface]
  :foreach ai in=[/ip address find where interface=$ifn] do={
    :local nw [/ip address get $ai network]
    :local cd [/ip address get $ai address]
    :local sl [:find $cd "/"]
    :if ([:len $nw] > 0 and [:typeof $sl] != "nil") do={ :set hbLanNets ($hbLanNets . "," . $nw . [:pick $cd $sl [:len $cd]]) }
  }
}
:do { /ip service set [find name="telnet"] disabled=yes } on-error={}
:do { /ip service set [find name="ftp"] disabled=yes } on-error={}
:local hbWs [/ip service find where name="www"]
:if ([:len $hbWs] = 1) do={
  :local hbWa [/ip service get $hbWs address]
  :if ([:len $hbWa] = 0 or $hbWa = "0.0.0.0/0") do={ :do { /ip service set $hbWs address=$hbLanNets } on-error={} }
}
:local hbApiService [/ip service find where name="api"]
:local hbApiAddresses [/ip service get $hbApiService address]
:if ([:len $hbApiAddresses] = 0 or $hbApiAddresses = "0.0.0.0/0") do={
  /ip service set $hbApiService disabled=no address=$hbLanNets
} else={
  :local hbApiNetworkAllowed false
  :foreach hbApiAddress in=[:toarray $hbApiAddresses] do={
    :if ($hbApiAddress = "${wireguardService.networkCidr}") do={ :set hbApiNetworkAllowed true }
  }
  :if ($hbApiNetworkAllowed = false) do={
    /ip service set $hbApiService disabled=no address=($hbApiAddresses . ",${wireguardService.networkCidr}")
  } else={ /ip service set $hbApiService disabled=no }
}

# ----------------------------------------------------------------------------
# 3. HOTSPOT + DHCP + DNS + NAT + RADIUS  (same as full bootstrap)
# ----------------------------------------------------------------------------
# Hotspot bridge is created in section 1; services are prepared before radio migration.

:local hbHotspotAddress [/ip address find where comment="HotBando hotspot gateway"]
:if ([:len $hbHotspotAddress] = 0) do={
  /ip address add address=${HOTSPOT_IP}/${hotspotPrefixLen} interface=$hotspotIface network=${hotspotNetBase} comment="HotBando hotspot gateway"
} else={
  :if ([:len $hbHotspotAddress] > 1) do={ :error "Multiple HotBando hotspot gateway addresses exist" }
  /ip address set $hbHotspotAddress address=${HOTSPOT_IP}/${hotspotPrefixLen} interface=$hotspotIface network=${hotspotNetBase}
}

:local hbPool [/ip pool find where name="hotbando-pool"]
:if ([:len $hbPool] = 0) do={
  /ip pool add name="hotbando-pool" ranges=${hotspotNetPrefix}.100-${hotspotNetPrefix}.200 comment="HotBando client pool"
} else={ /ip pool set $hbPool ranges=${hotspotNetPrefix}.100-${hotspotNetPrefix}.200 comment="HotBando client pool" }
:local hbDhcp [/ip dhcp-server find where name="hotbando-dhcp"]
:if ([:len $hbDhcp] = 0) do={
  /ip dhcp-server add name="hotbando-dhcp" interface=$hotspotIface address-pool=hotbando-pool lease-time=1h disabled=no comment="HotBando DHCP"
} else={ /ip dhcp-server set $hbDhcp interface=$hotspotIface address-pool=hotbando-pool lease-time=1h disabled=no comment="HotBando DHCP" }
:local hbDhcpNetwork [/ip dhcp-server network find where address="${hotspotCidr}"]
:if ([:len $hbDhcpNetwork] = 0) do={
  /ip dhcp-server network add address=${hotspotCidr} gateway=${HOTSPOT_IP} dns-server=${HOTSPOT_IP} comment="HotBando DHCP network"
} else={
  :if ([:len $hbDhcpNetwork] > 1) do={ :error "Multiple DHCP networks match the HotBando subnet" }
  :if ([/ip dhcp-server network get $hbDhcpNetwork gateway] != "${HOTSPOT_IP}") do={ :error "Existing DHCP network gateway conflicts with HotBando; left unchanged" }
  :if ([/ip dhcp-server network get $hbDhcpNetwork dns-server] != "${HOTSPOT_IP}") do={ :error "Existing DHCP network DNS conflicts with HotBando; left unchanged" }
}
# ^ hand out the router itself as DNS so the captive-portal names below resolve

:local hbDnsServers [/ip dns get servers]
:if ([:len $hbDnsServers] = 0) do={
  /ip dns set allow-remote-requests=yes servers=${HOTSPOT_DNS}
} else={
  :local hbHotspotDnsAlreadyPresent false
  :foreach hbDnsServer in=[:toarray $hbDnsServers] do={
    :if ($hbDnsServer = "${HOTSPOT_DNS}") do={ :set hbHotspotDnsAlreadyPresent true }
  }
  :if ($hbHotspotDnsAlreadyPresent) do={
    /ip dns set allow-remote-requests=yes
  } else={
    /ip dns set allow-remote-requests=yes servers=($hbDnsServers . ",${HOTSPOT_DNS}")
  }
}
:log info "HB_PROVISION_REMOVE dns-static HotBando-captive"
/ip dns static remove [find comment="HotBando captive"]
/ip dns static add name="connectivitycheck.gstatic.com" address=${HOTSPOT_IP} ttl=1m comment="HotBando captive"
/ip dns static add name="connectivitycheck.android.com" address=${HOTSPOT_IP} ttl=1m comment="HotBando captive"
/ip dns static add name="captive.apple.com" address=${HOTSPOT_IP} ttl=1m comment="HotBando captive"
/ip dns static add name="msftconnecttest.com" address=${HOTSPOT_IP} ttl=1m comment="HotBando captive"
/ip dns static add name="www.msftconnecttest.com" address=${HOTSPOT_IP} ttl=1m comment="HotBando captive"
/ip dns static add name="msftncsi.com" address=${HOTSPOT_IP} ttl=1m comment="HotBando captive"
/ip dns static add name="www.msftncsi.com" address=${HOTSPOT_IP} ttl=1m comment="HotBando captive"
/ip dns static add name="detectportal.firefox.com" address=${HOTSPOT_IP} ttl=1m comment="HotBando captive"
/ip dns static add name="nmcheck.gnome.org" address=${HOTSPOT_IP} ttl=1m comment="HotBando captive"

/ip firewall nat remove [find comment="HotBando masquerade"]
/ip firewall nat add chain=srcnat src-address=${hotspotCidr} action=masquerade comment="HotBando masquerade"
/ip firewall nat remove [find comment="HotBando http"]
/ip firewall nat remove [find comment="HotBando https"]
/ip firewall nat remove [find comment="HotBando dns" and dynamic=no]
/ip firewall nat add chain=dstnat protocol=udp dst-port=53 in-interface=$hotspotIface action=redirect to-ports=53 comment="HotBando dns"
/ip firewall nat add chain=dstnat protocol=tcp dst-port=53 in-interface=$hotspotIface action=redirect to-ports=53 comment="HotBando dns"
/ip firewall filter remove [find comment="HotBando DNS" and dynamic=no]
/ip firewall filter remove [find comment="HotBando DHCP" and dynamic=no]
/ip firewall filter remove [find comment="HotBando HotSpot input" and dynamic=no]
/ip firewall filter remove [find comment="HotBando ICMP" and dynamic=no]
/ip firewall filter remove [find comment="HotBando guest isolation" and dynamic=no]
/ip firewall filter remove [find comment="HotBando no-fasttrack" and dynamic=no]
/ip firewall filter add chain=input protocol=udp dst-port=53 in-interface=$hotspotIface action=accept place-before=0 comment="HotBando DNS"
/ip firewall filter add chain=input protocol=tcp dst-port=53 in-interface=$hotspotIface action=accept place-before=0 comment="HotBando DNS"
/ip firewall filter add chain=input protocol=udp dst-port=67,68 in-interface=$hotspotIface action=accept place-before=0 comment="HotBando DHCP"
/ip firewall filter add chain=input dst-address=${HOTSPOT_IP} protocol=tcp dst-port=80,443,64872-64875 in-interface=$hotspotIface action=accept place-before=0 comment="HotBando HotSpot input"
/ip firewall filter add chain=input protocol=icmp in-interface=$hotspotIface action=accept place-before=0 comment="HotBando ICMP"
/ip firewall filter add chain=forward in-interface=$hotspotIface dst-address=10.0.0.0/8 action=drop place-before=0 comment="HotBando guest isolation"
/ip firewall filter add chain=forward in-interface=$hotspotIface dst-address=172.16.0.0/12 action=drop place-before=0 comment="HotBando guest isolation"
/ip firewall filter add chain=forward in-interface=$hotspotIface dst-address=192.168.0.0/16 action=drop place-before=0 comment="HotBando guest isolation"
:local hbFtRules [/ip firewall filter find where chain="forward" and action="fasttrack-connection" and dynamic=no]
:if ([:len $hbFtRules] > 0) do={
  :local hbFt [:pick $hbFtRules 0]
  /ip firewall filter add chain=forward src-address=${hotspotCidr} connection-state=established,related action=accept place-before=$hbFt comment="HotBando no-fasttrack"
  /ip firewall filter add chain=forward dst-address=${hotspotCidr} connection-state=established,related action=accept place-before=$hbFt comment="HotBando no-fasttrack"
}

# Update the identified HotBando profile/server in place to avoid disconnecting
# clients during a retry. Same-name unowned resources were rejected in preflight.
:local hbProfile [/ip hotspot profile find where name="hotbando-profile"]
:if ([:len $hbProfile] = 0) do={
  /ip hotspot profile add name="hotbando-profile"
}
:set hbProfile [/ip hotspot profile find where name="hotbando-profile"]
/ip hotspot profile set $hbProfile login-by=http-pap,http-chap,mac html-directory=hotspot use-radius=yes
/ip hotspot profile set $hbProfile radius-accounting=yes radius-interim-update=30s
/ip hotspot profile set $hbProfile radius-mac-format=XX:XX:XX:XX:XX:XX hotspot-address=${HOTSPOT_IP}
/ip hotspot profile set $hbProfile dns-name="hotspot.hotbando.local"
# mac-auth-mode is unavailable on very old RouterOS builds; set it separately
# so the profile is still created (and the portal still works) if unsupported.
:do { /ip hotspot profile set [find name="hotbando-profile"] mac-auth-mode=mac-as-username-and-password } on-error={}
:local hbHotspotServer [/ip hotspot find where name="hotbando-server"]
:if ([:len $hbHotspotServer] = 0) do={
  /ip hotspot add name="hotbando-server" interface=$hotspotIface address-pool=hotbando-pool profile=hotbando-profile disabled=no
} else={ /ip hotspot set $hbHotspotServer interface=$hotspotIface address-pool=hotbando-pool profile=hotbando-profile disabled=no }

/ip hotspot walled-garden remove [find comment="HotBando server" and dynamic=no]
/ip hotspot walled-garden remove [find comment="HotBando server (www)" and dynamic=no]
/ip hotspot walled-garden remove [find comment="HotBando portal" and dynamic=no]
/ip hotspot walled-garden remove [find comment="HotBando portal (www)" and dynamic=no]
/ip hotspot walled-garden remove [find comment="HotBando portal CSS" and dynamic=no]
/ip hotspot walled-garden remove [find comment="HotBando portal fonts" and dynamic=no]
/ip hotspot walled-garden remove [find comment="HotBando portal icons" and dynamic=no]
/ip hotspot walled-garden remove [find comment="HotBando portal libs" and dynamic=no]
# IP-level rules live in the "ip" submenu, where the action is accept (not
# allow). Clear our old entries first so re-provisioning is idempotent.
/ip hotspot walled-garden ip remove [find comment="HotBando server IP"]
:log info "HB_PROVISION_REMOVE walled-garden-ip HotBando-DNS"
/ip hotspot walled-garden ip remove [find comment="HotBando DNS"]
${serverWalledGardenRules()}
/ip hotspot walled-garden ip add action=accept protocol=udp dst-port=53 comment="HotBando DNS"
/ip hotspot walled-garden ip add action=accept protocol=tcp dst-port=53 comment="HotBando DNS"
# IMPORTANT: never whitelist the OS captive-portal probe hosts
# (connectivitycheck.gstatic.com, captive.apple.com, msftconnecttest.com,
# detectportal.firefox.com, ...). Whitelisting them lets the phone's probe
# succeed, so the OS reports "connected, internet works" and never opens the
# captive portal. Leave them intercepted so the hotspot redirects the probe.
# Portal CDN (Tailwind, fonts, icons) so the login page renders fully
# inside the phone captive browser before login
/ip hotspot walled-garden add action=allow dst-host="cdn.tailwindcss.com" comment="HotBando portal CSS"
/ip hotspot walled-garden add action=allow dst-host="fonts.googleapis.com" comment="HotBando portal fonts"
/ip hotspot walled-garden add action=allow dst-host="fonts.gstatic.com" comment="HotBando portal fonts"
/ip hotspot walled-garden add action=allow dst-host="cdnjs.cloudflare.com" comment="HotBando portal icons"
/ip hotspot walled-garden add action=allow dst-host="unpkg.com" comment="HotBando portal libs"
/ip hotspot walled-garden add action=allow dst-host="cdn.jsdelivr.net" comment="HotBando portal libs"

:local hbRadius [/radius find where comment="HotBando FreeRADIUS"]
:if ([:len $hbRadius] > 1) do={ :error "Multiple HotBando RADIUS entries exist" }
:if ([:len $hbRadius] = 0) do={
  /radius add address=${wireguardService.serverIp} secret="${sanitize(RADIUS_SECRET)}" service=hotspot authentication-port=1812 accounting-port=1813 timeout=3000ms src-address=${assignedIp} comment="HotBando FreeRADIUS"
} else={
  /radius set $hbRadius address=${wireguardService.serverIp} secret="${sanitize(RADIUS_SECRET)}" service=hotspot authentication-port=1812 accounting-port=1813 timeout=3000ms src-address=${assignedIp}
}
# HotBando uses the router as a RADIUS client for Access-Request and
# Accounting-Request traffic to FreeRADIUS (UDP 1812/1813). It does not send
# CoA or Disconnect-Request packets to the router, so preserve the operator's
# independent /radius incoming accept and port settings.

:local hbFreeProfile [/ip hotspot user profile find where name="hotbando-free"]
:if ([:len $hbFreeProfile] = 0) do={ /ip hotspot user profile add name="hotbando-free" }
:set hbFreeProfile [/ip hotspot user profile find where name="hotbando-free"]
/ip hotspot user profile set $hbFreeProfile rate-limit="3M/3M 512K/512K 2000/2000" idle-timeout=30m session-timeout=2h
:set hbPP [/ip hotspot user profile find where name="hotbando-paid"]
:if ([:len $hbPP] = 0) do={ /ip hotspot user profile add name="hotbando-paid" }
:set hbPP [/ip hotspot user profile find where name="hotbando-paid"]
/ip hotspot user profile set $hbPP rate-limit="12M/12M 1M/1M 5000/5000" idle-timeout=1h session-timeout=24h
:set hbVP [/ip hotspot user profile find where name="hotbando-vip"]
:if ([:len $hbVP] = 0) do={ /ip hotspot user profile add name="hotbando-vip" }
:set hbVP [/ip hotspot user profile find where name="hotbando-vip"]
/ip hotspot user profile set $hbVP rate-limit="50M/50M 5M/5M 10000/10000" idle-timeout=2h session-timeout=168h

# Only emit the admin hotspot user when a strong password is configured.
${HOTSPOT_ADMIN_PASSWORD ? `:local hbAdminUser [/ip hotspot user find where name="admin"]
:if ([:len $hbAdminUser] = 0) do={ /ip hotspot user add name="admin" password="${sanitize(HOTSPOT_ADMIN_PASSWORD)}" profile=hotbando-vip server=hotbando-server comment="HotBando admin" } else={ /ip hotspot user set $hbAdminUser password="${sanitize(HOTSPOT_ADMIN_PASSWORD)}" profile=hotbando-vip server=hotbando-server comment="HotBando admin" }` : `# HotBando admin hotspot user not created: HOTSPOT_ADMIN_PASSWORD is not configured`}

${wifiBridgeMigration}

:log info "HB_PROVISION_REMOVE scheduler HotBando-watchdog"
/system scheduler remove [find name="hotbando-watchdog" comment="HotBando watchdog"]
/system scheduler add name="hotbando-watchdog" interval=2m on-event={
  :do { /ip hotspot set [find name="hotbando-server"] disabled=no } on-error={}
  :do { /radius enable [find comment="HotBando FreeRADIUS"] } on-error={}
  :do { /interface wireguard set [find name="wg-hotbando"] disabled=no } on-error={}
  :do { /ip service set [find name="api"] disabled=no } on-error={}
  :do { /radius set [find comment="HotBando FreeRADIUS"] address=${wireguardService.serverIp} src-address=${assignedIp} timeout=3000ms } on-error={}
} comment="HotBando watchdog"

# ----------------------------------------------------------------------------
# 4. WIFI SSID
#    (handled in section 1 together with the bridge membership so that both
#     legacy wireless and RouterOS 7 wifi radios are covered)
# ----------------------------------------------------------------------------

# ----------------------------------------------------------------------------
# 5. HEARTBEAT + REMOTE CONFIG PULL
#    Phones home hourly. The server can push updated config via the
#    /api/zero-touch/provision endpoint when router settings change.
# ----------------------------------------------------------------------------
:global hbPollUrl ""

# ----------------------------------------------------------------------------
# 6. CAPTIVE PORTAL REDIRECT PAGE
#    Replaces the stock MikroTik login page. It immediately sends the client
#    to the HotBando portal (which handles registration/payment), with a
#    visible button as a fallback if the meta refresh is blocked.
# ----------------------------------------------------------------------------
:delay 1
# A missing login.html must never abort the whole import (import stops at the
# first uncaught error, which would strand the router mid-provision).
:do { /file remove hotspot/login.html } on-error={}
:local portalUrl "${PUBLIC_BASE_URL}/hotspot?router_id=${routerID}&mac=\\$(mac)&ip=\\$(ip)"
:local loginHtml "<html><head><meta charset='utf-8'><meta http-equiv='refresh' content='0;url=$portalUrl'></head><body style='background:#0b0b12;color:#fff;font-family:sans-serif;text-align:center;padding:40px'><h2>HotBando WiFi</h2><a href='$portalUrl' style='background:#FF7A30;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none'>Open HotBando</a><script>location.href='$portalUrl';</script></body></html>"
/file add name="hotspot/login.html" contents=$loginHtml

# Install the completion heartbeat only after all required setup commands and
# the captive portal file have been applied. The server still verifies WG.
:local hbExpectedRevision "${sanitize(expectedRevision)}"
:do { /file remove [find name="hotbando-config-revision.txt"] } on-error={}
/file add name="hotbando-config-revision.txt" contents=$hbExpectedRevision
/system scheduler remove [find name="hotbando-heartbeat" comment="HotBando heartbeat v3"]
/system scheduler add name="hotbando-heartbeat" interval=2m start-time=startup on-event={
  :local hbHeartbeatCredential "${sanitize(credentials.heartbeatToken)}"
  :local hbHeartbeatRouter [:convert "${sanitize(routerID)}" to=url]
  :local hbHeartbeatRevision "${sanitize(expectedRevision)}"
  :do { /tool fetch url="${PUBLIC_BASE_URL}/api/zero-touch/heartbeat" http-method=post http-header-field="Content-Type:application/x-www-form-urlencoded" http-data=("credential=" . [:convert $hbHeartbeatCredential to=url] . "&router_id=" . $hbHeartbeatRouter . "&setup_complete=1&config_revision=" . [:convert $hbHeartbeatRevision to=url]) mode=https keep-result=no check-certificate=yes } on-error={}
} comment="HotBando heartbeat v3"
:local hbInstalledHeartbeat [/system scheduler find where name="hotbando-heartbeat"]
:if ([:len $hbInstalledHeartbeat] != 1) do={ :error "HotBando heartbeat scheduler was not installed uniquely" }
:local hbInstalledHeartbeatEvent [/system scheduler get $hbInstalledHeartbeat on-event]
:if (([/system scheduler get $hbInstalledHeartbeat comment] != "HotBando heartbeat v3") or ([/system scheduler get $hbInstalledHeartbeat disabled] != false) or ([:typeof [:find $hbInstalledHeartbeatEvent "${sanitize(routerID)}"]] = "nil") or ([:typeof [:find $hbInstalledHeartbeatEvent "${sanitize(expectedRevision)}"]] = "nil") or ([:typeof [:find $hbInstalledHeartbeatEvent "${PUBLIC_BASE_URL}/api/zero-touch/heartbeat"]] = "nil") or ([:typeof [:find $hbInstalledHeartbeatEvent ":local hbHeartbeatCredential \\\"${sanitize(credentials.heartbeatToken)}\\\""]] = "nil") or ([:typeof [:find $hbInstalledHeartbeatEvent "check-certificate=yes"]] = "nil")) do={ :error "HotBando heartbeat scheduler verification failed" }
:local hbHeartbeatRouter [:convert "${sanitize(routerID)}" to=url]
:local hbHeartbeatCredential "${sanitize(credentials.heartbeatToken)}"
:local hbHeartbeatRevision "${sanitize(expectedRevision)}"
:do { /tool fetch url="${PUBLIC_BASE_URL}/api/zero-touch/heartbeat" http-method=post http-header-field="Content-Type:application/x-www-form-urlencoded" http-data=("credential=" . [:convert $hbHeartbeatCredential to=url] . "&router_id=" . $hbHeartbeatRouter . "&setup_complete=1&config_revision=" . [:convert $hbHeartbeatRevision to=url]) mode=https keep-result=no check-certificate=yes } on-error={ :put "Configuration commands completed; server will mark online after a fresh WireGuard handshake." }

${legacyPollUpgrade}

# Mark completion only after a successful scheduler transfer.
:if ([:len [/file find where name="hotbando-config-applied.txt"]] = 0) do={ /file add name="hotbando-config-applied.txt" contents="# HOTBANDO-CONFIG-APPLIED-V1" }

:put "============================================="
:put "HotBando configuration script reached its final step. Online status awaits server handshake verification."
:put "Router: ${routerID}  WG IP: ${assignedIp}"
:put "SSID: ${sanitize(ssid)}"
:put "============================================="
`;
}

function generateProvisioningPackage(payload) {
    return createProvisioningPackage(payload).body;
}

function createProvisioningPackage(payload) {
    if (typeof payload !== 'string') throw new Error('A provisioning script payload is required');
    const sourceCommit = getProvisioningSourceCommit();
    if (!sourceCommit) throw new Error('Provisioning source commit is unavailable; refusing to deliver an untraceable package');
    const packageId = crypto.randomUUID();
    // Strip comment-only lines and leading indentation (preserving line count so
    // RouterOS error line numbers stay aligned) to keep packages comfortably
    // below the RouterOS 7.19 /file get 60 KiB limit.
    const compactPayload = payload.split(/\r?\n/).map((line) => {
        const trimmed = line.trim();
        return trimmed.startsWith('#') ? '' : trimmed;
    }).join('\n');
    const body = [
        '# HOTBANDO-PROVISION-V1',
        `# HOTBANDO-SOURCE-COMMIT: ${sourceCommit}`,
        `# HOTBANDO-PACKAGE-ID: ${packageId}`,
        `:log info "HB_CONFIG_TRACE source_commit=${sourceCommit} package_id=${packageId}"`,
        compactPayload
    ].join('\n');
    const payloadBytes = Buffer.byteLength(body, 'utf8');
    if (payloadBytes >= 58000) {
        const error = new Error(`RouterOS provisioning package exceeds the safe /file get limit (${payloadBytes} bytes; maximum 57999)`);
        error.code = 'HB_PROVISION_PACKAGE_TOO_LARGE';
        error.payloadBytes = payloadBytes;
        throw error;
    }
    const payloadSha256 = crypto.createHash('sha256').update(body, 'utf8').digest('hex');
    return { body, sourceCommit, packageId, payloadSha256, payloadBytes };
}

function getProvisioningSourceCommit() {
    // Platform/build metadata is authoritative. Generic GIT_COMMIT can be
    // inherited from a stale host env file and must never identify new images.
    for (const candidate of [process.env.RENDER_GIT_COMMIT, process.env.HOTBANDO_SOURCE_COMMIT]) {
        const commit = String(candidate || '').trim();
        if (/^[a-f0-9]{40}$/i.test(commit)) return commit.toLowerCase();
    }

    // Render normally provides RENDER_GIT_COMMIT. In environments that omit
    // it, resolve the checked-out source revision without invoking a shell.
    try {
        const { execFileSync } = require('child_process');
        const path = require('path');
        const checkedOutCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
            cwd: path.resolve(__dirname, '..'),
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            timeout: 5000
        }).trim();
        if (/^[a-f0-9]{40}$/i.test(checkedOutCommit)) return checkedOutCommit.toLowerCase();
    } catch (_) {
        // A source archive may not include Git metadata; do not invent a SHA.
    }
    return null;
}

function generateConfirmationScript({
    routerID,
    assignedIp,
    expectedRevision,
    serverPublicKey = wireguardService.ensureServerKeys().publicKey,
    serverIp = wireguardService.serverIp,
    credentials
} = {}) {
    if (!credentials?.heartbeatToken || !credentials?.pollToken) {
        throw new Error('Per-router polling and heartbeat credentials are required');
    }
    const id = sanitize(routerID);
    const rev = sanitize(expectedRevision || '');
    const wgIp = sanitize(assignedIp || '');
    const srvPub = sanitize(serverPublicKey || '');
    const srvIp = sanitize(serverIp || '');
    return `# HOTBANDO CONFIRMATION SCRIPT V1
:local hbConfirmErrors 0
:local hbRevFile [/file find where name="hotbando-config-revision.txt"]
:if ([:len $hbRevFile] != 1) do={ :set hbConfirmErrors ($hbConfirmErrors + 1); :log error "HotBando confirm: revision file missing" } else={
  :local hbActualRev [/file get $hbRevFile contents as-string]
  :if ($hbActualRev != "${rev}") do={ :set hbConfirmErrors ($hbConfirmErrors + 1); :log error ("HotBando confirm: revision mismatch expected=${rev} actual=" . $hbActualRev) }
}
:if ([:len [/ip pool find where name="hotbando-pool"]] != 1) do={ :set hbConfirmErrors ($hbConfirmErrors + 1); :log error "HotBando confirm: pool missing" }
:if ([:len [/ip dhcp-server find where name="hotbando-dhcp" and disabled=no]] != 1) do={ :set hbConfirmErrors ($hbConfirmErrors + 1); :log error "HotBando confirm: DHCP missing" }
:if ([:len [/ip hotspot find where name="hotbando-server" and disabled=no]] != 1) do={ :set hbConfirmErrors ($hbConfirmErrors + 1); :log error "HotBando confirm: HotSpot missing" }
:if ([:len [/radius find where comment="HotBando FreeRADIUS" and address="${srvIp}" and service="hotspot" and authentication-port="1812" and accounting-port="1813"]] != 1) do={ :set hbConfirmErrors ($hbConfirmErrors + 1); :log error "HotBando confirm: RADIUS entry missing" }
:local hbWgIface [/interface wireguard find where name="wg-hotbando" and disabled=no]
:local hbWgPeer [/interface wireguard peers find where interface="wg-hotbando" and public-key="${srvPub}"]
:local hbWgAddr [/ip address find where interface="wg-hotbando" and address="${wgIp}/32"]
:if ([:len $hbWgIface] != 1 or [:len $hbWgPeer] != 1 or [:len $hbWgAddr] != 1) do={ :set hbConfirmErrors ($hbConfirmErrors + 1); :log error "HotBando confirm: WireGuard interface, peer, or tunnel address missing" }
:if ([:len $hbWgPeer] = 1) do={
  :local hbHandshake [/interface wireguard peers get [:pick $hbWgPeer 0] last-handshake]
  :log info ("HotBando confirm: latest WireGuard handshake=" . $hbHandshake)
}
:if ($hbConfirmErrors > 0) do={ :error ("HotBando confirmation failed checks=" . $hbConfirmErrors) }
/file add name="hotbando-config-applied.txt" contents="# HOTBANDO-CONFIG-APPLIED-V1"
:local hbPollFile "hb-confirm-status.txt"
:for hbRetry from=1 to=3 do={
  :do { /file remove [find name=$hbPollFile] } on-error={}
  :onerror hbConfirmFetchErr in={
    /tool fetch url="${PUBLIC_BASE_URL}/api/zero-touch/provision/status" http-method=post http-header-field="Content-Type:application/x-www-form-urlencoded" http-data=("router_id=" . [:convert "${id}" to=url] . "&credential=" . [:convert "${sanitize(credentials.pollToken)}" to=url] . "&config_revision=" . [:convert "${rev}" to=url]) dst-path=$hbPollFile mode=https check-certificate=yes idle-timeout=30s
  } do={ :delay 2s }
}
`;
}

async function revokeRouter(routerID, { reason = 'owner_revoked' } = {}) {
    if (!routerID) throw new Error('routerID is required');
    const [rows] = await db.execute(
        'SELECT router_id, wireguard_ip, wireguard_public_key FROM mikrotiks WHERE router_id = ? LIMIT 1',
        [routerID]
    );
    if (!rows.length) {
        const err = new Error('Router not found');
        err.statusCode = 404;
        throw err;
    }
    const router = rows[0];
    const { revokeCredentials } = require('../services/routerCredentials');
    let peerRemoval = { success: true, removed: false };
    if (router.wireguard_public_key) {
        peerRemoval = await wireguardService.removePeerFromServer(router.wireguard_public_key, {
            routerId: router.router_id,
            routerIp: router.wireguard_ip,
            reason
        });
    }
    await db.execute(
        `UPDATE mikrotiks SET status = 'offline', setup_status = 'revoked', wireguard_configured = 0,
            is_active = 0, updated_at = NOW() WHERE router_id = ?`,
        [router.router_id]
    );
    try { await revokeCredentials(router.router_id); } catch (_) {}
    try {
        await db.execute(
            `UPDATE router_provisioning_sessions SET state = 'revoked', revoked_at = NOW()
             WHERE (router_id = ? OR target_router_id = ?) AND state = 'issued'`,
            [router.router_id, router.router_id]
        );
    } catch (_) {}
    return {
        success: true,
        routerId: router.router_id,
        revokedIp: router.wireguard_ip || null,
        wireguardRemoved: Boolean(peerRemoval.removed),
        wireguardStatus: peerRemoval
    };
}

module.exports = {
    registerRouter,
    connectRouter,
    revokeRouter,
    provisionRouter,
    generateProvisionScript,
    generateBootstrapScript,
    generatePreparationScript,
    generateRegistrationScript,
    generateWaitScript,
    generatePollerRefreshScript,
    generateConfirmationScript,
    generateProvisioningPackage,
    createProvisioningPackage,
    getProvisioningSourceCommit,
    isHotspotDnsUdpRedirectReady
};
