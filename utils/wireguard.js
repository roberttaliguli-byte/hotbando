/**
 * WireGuard Service for the existing DigitalOcean hub.
 * The app publishes peer descriptors; the host watcher owns wg0.conf and
 * applies changes. The app never reads or generates the server private key.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('../config/database');
const logger = require('./logger');
const { encrypt, isEncrypted } = require('./encryption');
const {
    allocateWireGuardIp,
    isIPv4,
    parseReservedList,
    markAllocated,
    releaseAllocation
} = require('./wireguardAllocation');
const {
    statusFilePath,
    readStatusFile,
    validateHostIdentity,
    isWireGuardPublicKey
} = require('./wireguardHostStatus');
const { isFreshHandshake } = require('./routerLifecycle');

const WG_INTERFACE = process.env.WG_INTERFACE || 'wg0';
const WG_PORT = parseInt(process.env.WG_PORT) || 51820;
const WG_NETWORK = process.env.WG_NETWORK || '10.60.0.0/24';
const WG_SERVER_IP = process.env.WG_SERVER_IP || '10.60.0.1';
// Public uplink iface for NAT masquerade (GCP=ens4, DigitalOcean=eth0)
const WG_PUBLIC_IFACE = process.env.WG_PUBLIC_IFACE || 'eth0';

// Container paths: use shared volume for host-side WG management
// /host-wireguard maps to /etc/wireguard on the host
const WG_HOST_DIR = fs.existsSync('/host-wireguard') ? '/host-wireguard' : '/etc/wireguard';
const WG_KEYS_DIR = path.join(WG_HOST_DIR, 'hotbando-keys');
const SERVER_PUBLIC_KEY_FILE = path.join(WG_KEYS_DIR, 'server.key.pub');
const WG_CONF = path.join(WG_HOST_DIR, `${WG_INTERFACE}.conf`);
// The app never needs the server private key. It only needs the public key
// (to embed in router scripts) and a directory where it can drop public peer
// descriptors. The host watcher turns those descriptors into live wg0 peers.
const WG_SERVER_PUBLIC_KEY = (process.env.WG_SERVER_PUBLIC_KEY || '').trim();
const WG_PEERS_DIR = process.env.WG_PEERS_DIR || (
    fs.existsSync('/host-wireguard-peers')
        ? '/host-wireguard-peers'
        : path.join(WG_HOST_DIR, 'hotbando-peers')
);
const WG_STATUS_SOURCE = process.env.WG_STATUS_FILE || (
    fs.existsSync('/var/run/hotbando/wg-status-result')
        ? '/var/run/hotbando/wg-status-result'
        : path.join(WG_HOST_DIR, '.wg-status-result')
);
const getWGStatusFile = () => statusFilePath(WG_STATUS_SOURCE, fs);

class WireGuardService {
    constructor() {
        this.serverPublicIp = process.env.SERVER_PUBLIC_HOST || process.env.SERVER_PUBLIC_IP || 'hotbandowifi.online';
        this.listenPort = WG_PORT;
        this.networkCidr = WG_NETWORK;
        this.serverIp = WG_SERVER_IP;
        this.interfaceName = WG_INTERFACE;
    }

    // ── Router peer key generation (server private key stays on host) ──

    generateKeyPair() {
        const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519', {
            publicKeyEncoding: { type: 'spki', format: 'der' },
            privateKeyEncoding: { type: 'pkcs8', format: 'der' }
        });
        return {
            privateKey: privateKey.slice(-32).toString('base64'),
            publicKey: publicKey.slice(-32).toString('base64')
        };
    }

    generatePresharedKey() {
        return crypto.randomBytes(32).toString('base64');
    }

    // ── Existing host server identity (public status only) ──

    ensureServerKeys() {
        // Preferred: the public key is injected from the host. Never generate a
        // new server keypair inside the app container — the host wg0 interface
        // already owns the private key, and a fresh keypair would silently
        // produce router scripts that can never handshake.
        try {
            let livePublicKey = '';
            try { livePublicKey = String(readStatusFile(WG_STATUS_SOURCE, fs).serverPublicKey || '').trim(); }
            catch (_) { /* Existing deployments may not yet run the updated watcher. Operational writes fail closed below. */ }

            if (WG_SERVER_PUBLIC_KEY && livePublicKey && WG_SERVER_PUBLIC_KEY !== livePublicKey) {
                const error = new Error('Configured WireGuard server public key does not match the live host identity');
                error.code = 'WG_SERVER_PUBLIC_KEY_MISMATCH';
                throw error;
            }

            let publicKey = livePublicKey || WG_SERVER_PUBLIC_KEY;
            if (!publicKey && fs.existsSync(SERVER_PUBLIC_KEY_FILE)) {
                publicKey = fs.readFileSync(SERVER_PUBLIC_KEY_FILE, 'utf8').trim();
            }
            if (publicKey) {
                if (/CHANGE_ME|PLACEHOLDER|YOUR[_ -]/i.test(publicKey) || !isWireGuardPublicKey(publicKey)) {
                    const error = new Error('WireGuard server public key is malformed or a placeholder');
                    error.code = 'WG_SERVER_PUBLIC_KEY_INVALID';
                    throw error;
                }
                return { publicKey, privateKey: null };
            }

            throw new Error(
                'WG_SERVER_PUBLIC_KEY is not configured and no host server public key is mounted. ' +
                'Refusing to generate a new server keypair inside the app container.'
            );
        } catch (error) {
            if (/Refusing to generate/.test(error.message)) throw error;
            logger.error('Failed to read WireGuard server keys:', error.message);
            throw error;
        }
    }

    assertHostIdentity() {
        const status = readStatusFile(WG_STATUS_SOURCE, fs);
        const keys = this.ensureServerKeys();
        return validateHostIdentity(status, {
            interfaceName: this.interfaceName,
            listenPort: this.listenPort,
            serverIp: this.serverIp,
            network: this.networkCidr,
            serverPublicKey: keys.publicKey
        });
    }

    async waitForHostStatusAfter(previousUpdatedAt, { timeoutMs = 8000, intervalMs = 250 } = {}) {
        const deadline = Date.now() + timeoutMs;
        let latest = null;
        while (Date.now() <= deadline) {
            latest = await this.getServerStatus();
            if (latest.running && latest.identityVerified && Number(latest.updatedAt) > Number(previousUpdatedAt)) {
                return latest;
            }
            await new Promise(resolve => setTimeout(resolve, intervalMs));
        }
        const error = new Error('Host watcher did not publish fresh status after the apply request');
        error.code = latest?.identityErrorCode || 'WG_APPLY_NOT_CONFIRMED';
        throw error;
    }

    async waitForPeerApplied(routerIp, previousUpdatedAt, options) {
        const status = await this.waitForHostStatusAfter(previousUpdatedAt, options);
        const allowed = new Set((status.allowedIps || []).map(String));
        if (!allowed.has(String(routerIp)) && !allowed.has(`${routerIp}/32`)) {
            const error = new Error('Host watcher status does not include the requested router tunnel IP');
            error.code = 'WG_PEER_APPLY_NOT_CONFIRMED';
            throw error;
        }
        return status;
    }

    // ── Next available IP ──

    async getNextAvailableIp() {
        // Delegates to the safe allocator. It consults DB rows, published peer
        // descriptors and the host status file, honours WG_NETWORK / reserved
        // addresses, serializes concurrent requests, and NEVER returns a
        // hard-coded fallback address on failure.
        this.assertHostIdentity();
        return allocateWireGuardIp({
            db,
            fs,
            peersDir: WG_PEERS_DIR,
            statusFile: getWGStatusFile(),
            network: WG_NETWORK,
            serverIp: WG_SERVER_IP,
            reservedIps: parseReservedList(process.env.WG_RESERVED_IPS)
        });
    }

    // ── Peer descriptors (safe hand-off to the host watcher) ──
    //
    // The app container must not hold the server private key or write wg0.conf.
    // It only publishes one small descriptor per approved router into a shared
    // directory. The host-side watcher validates and applies them with `wg set`
    // and persists them into wg0.conf.

    ensurePeersDir() {
        try {
            fs.mkdirSync(WG_PEERS_DIR, { recursive: true, mode: 0o700 });
            return true;
        } catch (error) {
            logger.error('Cannot create WireGuard peers dir ' + WG_PEERS_DIR + ': ' + error.message);
            return false;
        }
    }

    peerFilePath(ip) {
        return path.join(WG_PEERS_DIR, `${String(ip).replace(/[^0-9.]/g, '')}.peer`);
    }

    revokeFilePath(ip) {
        return path.join(WG_PEERS_DIR, `${String(ip).replace(/[^0-9.]/g, '')}.revoke`);
    }

    hasUnsafeFieldChars(value) {
        return /[\s\u0000-\u001f\u007f]/.test(String(value ?? ''));
    }

    writeFileAtomicRestrictive(filePath, content, mode = 0o600) {
        const tmpPath = `${filePath}.tmp.${process.pid}`;
        try {
            fs.writeFileSync(tmpPath, content, { mode });
            try { fs.chmodSync(tmpPath, mode); } catch (_) {}
            fs.renameSync(tmpPath, filePath);
        } catch (err) {
            try { fs.unlinkSync(tmpPath); } catch (_) {}
            throw err;
        }
    }

    writePeerFile({ routerId, publicKey, ip, presharedKey }) {
        if (!this.ensurePeersDir()) return false;
        const cleanRouterId = String(routerId || '').trim();
        const cleanIp = String(ip || '').trim();
        const cleanPublicKey = String(publicKey || '').trim();
        const cleanPresharedKey = String(presharedKey || '').trim();

        if (!cleanRouterId || !cleanPublicKey || !isIPv4(cleanIp) || cleanIp === this.serverIp) {
            logger.warn('Refused to write invalid WireGuard peer descriptor', { routerId: cleanRouterId || null, ip: cleanIp || null });
            return false;
        }
        if (this.hasUnsafeFieldChars(cleanRouterId) || this.hasUnsafeFieldChars(cleanPublicKey) || this.hasUnsafeFieldChars(cleanPresharedKey)) {
            logger.warn('Refused to write WireGuard peer descriptor with unsafe whitespace/control characters', { routerId: cleanRouterId });
            return false;
        }

        const targetPath = this.peerFilePath(cleanIp);
        // Never silently overwrite an existing descriptor owned by a different router.
        try {
            if (fs.existsSync(targetPath)) {
                const [ownerId] = fs.readFileSync(targetPath, 'utf8').split('\t');
                if (ownerId && ownerId.trim() !== cleanRouterId) {
                    logger.error('Refused to overwrite existing WireGuard peer descriptor belonging to another router', {
                        ip: cleanIp, existingRouterId: ownerId.trim(), requestedRouterId: cleanRouterId
                    });
                    return false;
                }
            }
        } catch (err) {
            logger.warn('Failed checking existing WireGuard peer descriptor owner', { ip: cleanIp, message: err.message });
            return false;
        }

        // Drop any previous descriptor for the same router on a different IP.
        try {
            for (const name of fs.readdirSync(WG_PEERS_DIR)) {
                if (!name.endsWith('.peer')) continue;
                const full = path.join(WG_PEERS_DIR, name);
                if (full === targetPath) continue;
                const [existingRouter] = fs.readFileSync(full, 'utf8').split('\t');
                if (existingRouter === cleanRouterId) fs.unlinkSync(full);
            }
        } catch (e) { /* best effort */ }

        // Clear any prior revocation tombstone for this IP upon explicit approval/publication.
        try {
            const revokePath = this.revokeFilePath(cleanIp);
            if (fs.existsSync(revokePath)) fs.unlinkSync(revokePath);
        } catch (_) {}

        // Tab-separated: routerId, ip, publicKey, presharedKey
        const body = [
            cleanRouterId,
            cleanIp,
            cleanPublicKey,
            cleanPresharedKey
        ].join('\t') + '\n';
        this.writeFileAtomicRestrictive(targetPath, body, 0o600);
        return true;
    }

    // Publish every router the owner has approved (configuring/configured).
    //
    // setup_status is the approval source of truth. Do NOT filter on
    // wireguard_configured here: that flag is only a reporting column, and a
    // query that requires it (plus the reaper below) silently drops the peer
    // descriptor of an approved router whenever the flag is still 0 — which is
    // exactly how a connected router loses its tunnel peer after a resync.
    async syncPeerFilesFromDb() {
        if (!this.ensurePeersDir()) return false;

        let peers = [];
        try {
            const [rows] = await db.execute(`
                SELECT router_id, router_name, wireguard_ip, wireguard_public_key, wireguard_preshared_key
                FROM mikrotiks
                WHERE setup_status IN ('configuring', 'configured')
                  AND wireguard_ip IS NOT NULL AND wireguard_ip != ''
                  AND wireguard_public_key IS NOT NULL AND wireguard_public_key != ''
            `);
            peers = rows;
        } catch (e) {
            logger.warn('Could not read WireGuard peers from DB: ' + e.message);
            return false;
        }

        const approved = new Set(peers.map(p => String(p.router_id)));
        for (const peer of peers) {
            this.writePeerFile({
                routerId: peer.router_id,
                publicKey: peer.wireguard_public_key,
                ip: peer.wireguard_ip,
                // The generated RouterOS script does not configure a
                // preshared key, so the host peer must not require one.
                presharedKey: ''
            });
        }

        // Remove descriptors for routers that are no longer approved.
        try {
            for (const name of fs.readdirSync(WG_PEERS_DIR)) {
                if (!name.endsWith('.peer')) continue;
                const full = path.join(WG_PEERS_DIR, name);
                const [existingRouter] = fs.readFileSync(full, 'utf8').split('\t');
                if (!approved.has(existingRouter)) fs.unlinkSync(full);
            }
        } catch (e) { /* best effort */ }

        return true;
    }

    triggerApply() {
        try {
            if (!this.ensurePeersDir()) return false;
            const applyPath = path.join(WG_PEERS_DIR, '.apply');
            try {
                if (fs.lstatSync(applyPath).isDirectory()) {
                    // systemd.path MakeDirectory=yes can create .apply as a root-owned
                    // directory at boot when absent; remove empty directory before writing.
                    fs.rmdirSync(applyPath);
                }
            } catch (_) {
                // Missing .apply is expected before writeFileSync creates it.
            }
            this.writeFileAtomicRestrictive(applyPath, Date.now().toString(), 0o600);
            return true;
        } catch (error) {
            logger.warn('Could not signal WireGuard watcher: ' + error.message);
            return false;
        }
    }

    // Kept for backwards compatibility: returns a description, never writes
    // wg0.conf or exposes the server private key.
    async ensureServerConfig() {
        this.assertHostIdentity();
        await this.syncPeerFilesFromDb();
        return `peer descriptors in ${WG_PEERS_DIR}`;
    }

    // ── Apply peer descriptors (host watcher does the privileged work) ──

    async applyServerConfig() {
        let hostIdentity;
        try {
            hostIdentity = this.assertHostIdentity();
        } catch (error) {
            return { success: false, code: error.code || 'WG_HOST_IDENTITY_UNVERIFIED', message: error.message };
        }
        const synced = await this.syncPeerFilesFromDb();
        if (!synced) return { success: false, message: 'Could not synchronize approved WireGuard peers' };
        if (!this.triggerApply()) return { success: false, message: 'Could not signal the host WireGuard watcher' };

        try {
            const status = await this.waitForHostStatusAfter(hostIdentity.updatedAt);
            return {
                success: true,
                message: 'WireGuard server configured and running',
                status
            };
        } catch (error) {
            logger.error('Failed to apply WireGuard peers:', error.message);
            return { success: false, code: error.code || 'WG_APPLY_FAILED', message: error.message };
        }
    }

    // ── Add a peer to the server (publishes descriptor + triggers watcher) ──

    async addPeerToServer(routerId, routerPublicKey, routerIp) {
        try {
            const hostIdentity = this.assertHostIdentity();
            const written = this.writePeerFile({
                routerId,
                publicKey: routerPublicKey,
                ip: routerIp,
                // Keep host and router sides consistent: the provisioned
                // RouterOS peer does not send a preshared key.
                presharedKey: ''
            });
            if (!written) throw new Error('Could not write WireGuard peer descriptor');
            if (!this.triggerApply()) throw new Error('Could not signal the host WireGuard watcher');
            await this.waitForPeerApplied(routerIp, hostIdentity.updatedAt);
            return { success: true, applied: true, routerIp };
        } catch (error) {
            return {
                success: false,
                applied: false,
                code: error.code || 'WG_PEER_APPLY_FAILED',
                message: error.message,
                operation: error.code && String(error.code).startsWith('WG_HOST_') ? 'server-identity' : 'apply-peer',
                stage: 'host-watcher'
            };
        }
    }

    // ── Remove / revoke a peer (writes auditable .revoke marker + drops descriptor + triggers watcher) ──

    async removePeerFromServer(routerPublicKey, { routerId = null, routerIp = null, reason = 'revoked' } = {}) {
        try {
            const hostIdentity = this.assertHostIdentity();
            if (!routerPublicKey) throw new Error('routerPublicKey is required');
            if (!this.ensurePeersDir()) throw new Error('Peers directory is unavailable');
            let removedDescriptor = false;
            let resolvedIp = routerIp ? String(routerIp).trim() : null;
            let resolvedRouterId = routerId ? String(routerId).trim() : null;

            for (const name of fs.readdirSync(WG_PEERS_DIR)) {
                if (!name.endsWith('.peer')) continue;
                const full = path.join(WG_PEERS_DIR, name);
                const parts = fs.readFileSync(full, 'utf8').split('\t');
                if (parts[2] === routerPublicKey) {
                    if (!resolvedRouterId && parts[0]) resolvedRouterId = parts[0].trim();
                    if (!resolvedIp && parts[1]) resolvedIp = parts[1].trim();
                    fs.unlinkSync(full);
                    removedDescriptor = true;
                }
            }

            if (!resolvedIp) {
                try {
                    const [rows] = await db.execute(
                        'SELECT router_id, wireguard_ip FROM mikrotiks WHERE wireguard_public_key = ? LIMIT 1',
                        [routerPublicKey]
                    );
                    if (rows[0]?.wireguard_ip) resolvedIp = String(rows[0].wireguard_ip).trim();
                    if (!resolvedRouterId && rows[0]?.router_id) resolvedRouterId = String(rows[0].router_id).trim();
                } catch (_) { /* DB optional during standalone teardown */ }
            }

            const allowedOnHost = (hostIdentity && Array.isArray(hostIdentity.allowedIps))
                ? hostIdentity.allowedIps.map(String)
                : [];
            const needsHostApply = removedDescriptor || (resolvedIp && (allowedOnHost.includes(resolvedIp) || allowedOnHost.includes(`${resolvedIp}/32`)));
            if (!needsHostApply && !resolvedIp) return { success: true, removed: false };

            const cleanReason = String(reason || 'revoked').replace(/[\t\r\n\u0000-\u001f]+/g, ' ').trim().slice(0, 120) || 'revoked';
            if (resolvedIp && isIPv4(resolvedIp)) {
                const revokeBody = [
                    resolvedRouterId || '',
                    resolvedIp,
                    String(routerPublicKey).trim(),
                    new Date().toISOString(),
                    cleanReason
                ].join('\t') + '\n';
                this.writeFileAtomicRestrictive(this.revokeFilePath(resolvedIp), revokeBody, 0o600);
            }

            if (!this.triggerApply()) throw new Error('Could not signal the host WireGuard watcher');
            const status = await this.waitForHostStatusAfter(hostIdentity.updatedAt);
            if (resolvedIp && (status.allowedIps || []).map(String).some(ip => ip === resolvedIp || ip === `${resolvedIp}/32`)) {
                const error = new Error('Host watcher status still contains the revoked router tunnel IP');
                error.code = 'WG_PEER_REMOVAL_NOT_CONFIRMED';
                throw error;
            }
            logger.info('WireGuard peer revoked explicitly', {
                routerId: resolvedRouterId || null,
                ip: resolvedIp || null,
                reason: cleanReason
            });
            return {
                success: true,
                removed: true,
                revokedIp: resolvedIp || null,
                routerId: resolvedRouterId || null,
                reason: cleanReason
            };
        } catch (error) {
            return { success: false, code: error.code || 'WG_PEER_REMOVE_FAILED', message: error.message };
        }
    }

    // ── Get WireGuard status (runs on host via shared volume + status file) ──

    classifyHostStatusError(code) {
        switch (code) {
            case 'WG_HOST_INTERFACE_DOWN':
                return 'interface_unavailable';
            case 'WG_HOST_APPLY_BLOCKED':
            case 'WG_HOST_APPLY_FAILED':
                return 'apply_failed';
            case 'WG_HOST_STATUS_STALE':
            case 'WG_HOST_STATUS_INVALID':
            case 'WG_HOST_STATUS_IS_DIRECTORY':
                return 'watcher_unavailable';
            default:
                return 'status_source_unavailable';
        }
    }

    readPublishedDescriptorsMap() {
        const publishedByRouter = new Map();
        const publishedByIp = new Map();
        try {
            for (const name of fs.readdirSync(WG_PEERS_DIR)) {
                if (!name.endsWith('.peer')) continue;
                const full = path.join(WG_PEERS_DIR, name);
                const [routerId, ip, publicKey] = fs.readFileSync(full, 'utf8').trim().split('\t');
                if (routerId && ip && publicKey) {
                    publishedByRouter.set(String(routerId), { ip, publicKey });
                    publishedByIp.set(String(ip), { routerId, publicKey });
                }
            }
        } catch (_) { /* peers dir optional before first apply */ }
        return { publishedByRouter, publishedByIp };
    }

    async getServerStatus() {
        const base = {
            running: false,
            interface: this.interfaceName,
            listenPort: this.listenPort,
            serverIp: this.serverIp,
            serverPublicIp: this.serverPublicIp,
            network: this.networkCidr
        };
        // Host watcher status (written by /usr/local/bin/hotbando-wg-apply)
        const statusResult = getWGStatusFile();

        try {
            if (fs.existsSync(statusResult)) {
                const data = readStatusFile(statusResult, fs);
                const hostPort = Number(data.listenPort) || 0;
                if (hostPort && hostPort !== this.listenPort) {
                    logger.warn(
                        `WireGuard listen port mismatch: WG_PORT=${this.listenPort} ` +
                        `but host wg0 listens on ${hostPort}. Router scripts will use ` +
                        `${this.listenPort} — align WG_PORT with the host before provisioning.`
                    );
                }
                let identityVerified = false;
                let identityErrorCode = null;
                try {
                    validateHostIdentity(data, {
                        interfaceName: this.interfaceName,
                        listenPort: this.listenPort,
                        serverIp: this.serverIp,
                        network: this.networkCidr,
                        serverPublicKey: WG_SERVER_PUBLIC_KEY || undefined
                    });
                    identityVerified = true;
                } catch (error) {
                    identityErrorCode = error.code || 'WG_HOST_IDENTITY_UNVERIFIED';
                    logger.warn(`WireGuard host identity not verified (${identityErrorCode})`);
                }
                const updatedAt = Number(data.updatedAt);
                const ageSeconds = Number.isFinite(updatedAt) ? (Date.now() / 1000) - updatedAt : Infinity;
                const freshStatus = Number.isFinite(ageSeconds) && ageSeconds >= -30 && ageSeconds <= 180;
                return {
                    ...base,
                    ...data,
                    statusSourceAvailable: true,
                    watcherHealthy: freshStatus && data.applyBlocked !== true && !data.applyError,
                    interfaceAvailable: data.running === true,
                    applyBlocked: Boolean(data.applyBlocked),
                    applyFailed: Boolean(data.applyBlocked || data.applyError),
                    reportedRunning: data.running === true,
                    running: identityVerified && data.running === true,
                    identityVerified,
                    identityErrorCode
                };
            }
        } catch (e) {
            const code = e.code || 'WG_HOST_STATUS_UNAVAILABLE';
            logger.warn(`WireGuard host status unavailable (${code})`);
            return {
                ...base,
                statusSourceAvailable: false,
                watcherHealthy: false,
                interfaceAvailable: false,
                applyFailed: false,
                identityVerified: false,
                identityErrorCode: code,
                peers: []
            };
        }

        return {
            running: false,
            interface: this.interfaceName,
            listenPort: this.listenPort,
            serverIp: this.serverIp,
            serverPublicIp: this.serverPublicIp,
            network: this.networkCidr,
            statusSourceAvailable: false,
            watcherHealthy: false,
            interfaceAvailable: false,
            applyFailed: false,
            identityVerified: false,
            identityErrorCode: 'WG_HOST_STATUS_UNAVAILABLE',
            peers: []
        };
    }

    // ── Generate MikroTik WireGuard config commands ──

    generateMikroTikConfig(options) {
        const { routerName, assignedIp, privateKey, publicKey, serverPublicKey, serverEndpoint } = options;

        return `
# WireGuard Configuration — ${routerName}
# Generated: ${new Date().toISOString()}

# 1. Create WireGuard interface
/interface wireguard add name=wg-hotbando listen-port=13231 private-key="${privateKey}"

# 2. Add server as peer
/interface wireguard peers add \\
    interface=wg-hotbando \\
    public-key="${serverPublicKey}" \\
    endpoint-address=${serverEndpoint} \\
    endpoint-port=${this.listenPort} \\
    allowed-address=${this.serverIp}/32 \\
    persistent-keepalive=25s

# 3. Assign IP
/ip address add address=${assignedIp}/32 interface=wg-hotbando

# 4. Route to server network
/ip route add dst-address=${this.serverIp}/32 gateway=wg-hotbando

# 5. Firewall: allow WG traffic
/ip firewall filter add chain=input protocol=udp dst-port=13231 action=accept comment="WireGuard Input"
/ip firewall filter add chain=forward in-interface=wg-hotbando action=accept comment="WireGuard Fwd In"
/ip firewall filter add chain=forward out-interface=wg-hotbando action=accept comment="WireGuard Fwd Out"

# 6. Restrict API access to WG network
/ip service set api address=${this.networkCidr}
`;
    }

    // ── Database persistence ──

    async saveRouterWireGuard(routerId, assignedIp, publicKey, privateKey, presharedKey) {
        try {
            const [result] = await db.execute(`
                UPDATE mikrotiks SET
                    wireguard_ip = ?,
                    wireguard_public_key = ?,
                    wireguard_private_key = ?,
                    wireguard_preshared_key = ?,
                    wireguard_configured = 0,
                    setup_status = 'configuring',
                    setup_completed_at = NULL,
                    updated_at = NOW()
                WHERE router_id = ?
            `, [assignedIp, publicKey, privateKey, presharedKey, routerId]);
            if (!result?.affectedRows) throw new Error('Router WireGuard identity row was not updated');
            markAllocated(assignedIp);
            return { success: true };
        } catch (e) {
            releaseAllocation(assignedIp);
            logger.error('Could not save Router WireGuard info: ' + e.message);
            throw e;
        }
    }

    async getWireGuardPeers() {
        let runtimeStatus = null;
        let hostStatusError = null;
        try {
            const statusFile = getWGStatusFile();
            if (!fs.existsSync(statusFile)) {
                hostStatusError = {
                    code: 'WG_HOST_STATUS_UNAVAILABLE',
                    message: 'WireGuard host watcher status file is unavailable'
                };
            } else {
                const candidate = readStatusFile(statusFile, fs);
                validateHostIdentity(candidate, {
                    interfaceName: this.interfaceName,
                    listenPort: this.listenPort,
                    serverIp: this.serverIp,
                    network: this.networkCidr,
                    serverPublicKey: this.ensureServerKeys().publicKey
                });
                runtimeStatus = candidate;
            }
        } catch (error) {
            runtimeStatus = null;
            hostStatusError = {
                code: error.code || 'WG_HOST_STATUS_UNAVAILABLE',
                message: error.message || 'WireGuard host management mechanism is unavailable'
            };
        }

        const hostFleetState = hostStatusError ? this.classifyHostStatusError(hostStatusError.code) : null;

        let peers = [];
        try {
            const [rows] = await db.execute(`
                SELECT router_id, router_name, wireguard_ip, wireguard_public_key, status, last_seen,
                       wireguard_configured, setup_status
                FROM mikrotiks
                WHERE (wireguard_configured = 1 OR (wireguard_ip IS NOT NULL AND wireguard_ip != ''))
                  AND COALESCE(setup_status, '') != 'revoked'
                ORDER BY wireguard_ip
            `);
            peers = rows;
        } catch (error) {
            logger.error(`Database query failed while loading WireGuard peers (${error.code || 'DB_QUERY_FAILED'})`, {
                code: error.code || null,
                message: error.message
            });
            return {
                success: false,
                code: 'DB_QUERY_FAILED',
                fleetState: 'database_unavailable',
                dbErrorCode: error.code || null,
                message: 'Database unavailable while loading registered WireGuard peers',
                managementAvailable: !hostStatusError,
                hostStatusVerified: !hostStatusError,
                statusSummary: hostStatusError
                    ? `Database unavailable and WireGuard host status unavailable (${hostStatusError.code})`
                    : 'Database unavailable while loading registered WireGuard peers',
                peers: []
            };
        }

        const { publishedByRouter } = this.readPublishedDescriptorsMap();
        const appliedAllowedIps = new Set((runtimeStatus?.allowedIps || []).map(ip => String(ip).split('/')[0]));

        const mappedPeers = peers.map(p => {
            const rawHandshake = runtimeStatus?.peerHandshakes?.[p.wireguard_public_key];
            const handshake = Number(rawHandshake) || 0;
            const handshakeIsFresh = !hostStatusError && isFreshHandshake(rawHandshake);
            const descriptorPublished = publishedByRouter.has(String(p.router_id));
            const peerApplied = !hostStatusError && Boolean(p.wireguard_ip) && appliedAllowedIps.has(String(p.wireguard_ip));
            const approved = ['configuring', 'configured'].includes(String(p.setup_status || ''));

            // Heartbeat/active-peer counts do not prove a WireGuard session.
            // Only a verified host status + recent per-key handshake marks online.
            const peerIsOnline = p.setup_status === 'configured' &&
                !hostStatusError &&
                runtimeStatus?.running === true &&
                handshakeIsFresh;

            let peerState;
            if (hostStatusError) {
                peerState = hostFleetState === 'apply_failed' ? 'apply_failed' : 'status_unavailable';
            } else if (!approved) {
                peerState = 'not_approved';
            } else if (!peerApplied && descriptorPublished) {
                peerState = 'descriptor_pending';
            } else if (!peerApplied) {
                peerState = 'descriptor_pending';
            } else if (peerIsOnline) {
                peerState = 'connected';
            } else if (handshake > 0) {
                peerState = 'stale_handshake';
            } else {
                peerState = 'no_handshake';
            }

            return {
                routerId: p.router_id,
                name: p.router_name,
                wgIp: p.wireguard_ip,
                publicKey: p.wireguard_public_key,
                wireguardConfigured: Number(p.wireguard_configured) === 1,
                setupStatus: p.setup_status || null,
                descriptorPublished,
                peerApplied,
                peerState,
                status: peerIsOnline ? 'online' : 'offline',
                handshakeEpochSeconds: handshake > 0 ? handshake : null,
                lastHandshakeAt: handshake > 0 ? new Date(handshake * 1000).toISOString() : null,
                handshakeAgeSeconds: handshake > 0 ? Math.max(0, Math.floor((Date.now() / 1000) - handshake)) : null,
                lastSeen: handshake > 0
                    ? new Date(handshake * 1000).toISOString()
                    : p.last_seen
            };
        });

        if (hostStatusError) {
            logger.error(`WireGuard host management unavailable (${hostStatusError.code}): ${hostStatusError.message}`);
            return {
                success: false,
                managementAvailable: false,
                hostStatusVerified: false,
                fleetState: hostFleetState,
                code: hostStatusError.code,
                message: hostStatusError.message,
                hasRegisteredPeers: mappedPeers.length > 0,
                peerCount: mappedPeers.length,
                statusSummary: `WireGuard management unavailable (${hostStatusError.code})`,
                peers: mappedPeers
            };
        }

        if (mappedPeers.length === 0) {
            return {
                success: true,
                managementAvailable: true,
                hostStatusVerified: true,
                fleetState: 'no_registered_peers',
                hasRegisteredPeers: false,
                peerCount: 0,
                statusSummary: 'no registered peers',
                peers: []
            };
        }

        return {
            success: true,
            managementAvailable: true,
            hostStatusVerified: true,
            fleetState: 'operational',
            hasRegisteredPeers: true,
            peerCount: mappedPeers.length,
            statusSummary: `${mappedPeers.filter(p => p.status === 'online').length} of ${mappedPeers.length} peer(s) online`,
            peers: mappedPeers
        };
    }

    async protectRouterKeyMaterial(routerId, privateKey, presharedKey = '') {
        if (!routerId || !privateKey) throw new Error('Router identity and private key are required for secure storage');
        const storedPrivate = isEncrypted(privateKey) ? privateKey : encrypt(privateKey);
        const storedPreshared = isEncrypted(presharedKey) ? presharedKey : encrypt(presharedKey || '');
        if (storedPrivate === privateKey && storedPreshared === (presharedKey || '')) return;
        const [result] = await db.execute(
            `UPDATE mikrotiks SET wireguard_private_key = ?, wireguard_preshared_key = ?
             WHERE router_id = ? AND wireguard_private_key = ? AND COALESCE(wireguard_preshared_key, '') = ?`,
            [storedPrivate, storedPreshared, routerId, privateKey, presharedKey || '']
        );
        const affected = Number(result?.affectedRows ?? result?.rowCount ?? 0);
        if (!affected) {
            const [rows] = await db.execute(
                'SELECT wireguard_private_key, wireguard_preshared_key FROM mikrotiks WHERE router_id = ?', [routerId]
            );
            if (!rows[0] || !isEncrypted(rows[0].wireguard_private_key) ||
                (rows[0].wireguard_preshared_key && !isEncrypted(rows[0].wireguard_preshared_key))) {
                throw new Error('Legacy WireGuard key material could not be migrated to encrypted storage');
            }
        }
    }

    // ── Legacy helpers (kept for backward compat) ──

    generateServerConfig(peers = []) {
        const prefix = String(this.networkCidr).split('/')[1] || '24';
        let config = `# HotBando WireGuard Server\n[Interface]\nAddress = ${this.serverIp}/${prefix}\nListenPort = ${this.listenPort}\nPrivateKey = <SERVER_PRIVATE_KEY>\n`;
        peers.forEach(peer => {
            config += `\n[Peer]\nPublicKey = ${peer.publicKey}\nAllowedIPs = ${peer.allowedIp}/32\n`;
        });
        return config;
    }

    getVpsSetupGuide() {
        return `# This server IS the WireGuard hub. No external VPS needed.
# WireGuard is managed automatically by the system.
# Server public host: ${this.serverPublicIp}
# WireGuard port: ${this.listenPort}
# Network: ${this.networkCidr}`;
    }
}

module.exports = new WireGuardService();
