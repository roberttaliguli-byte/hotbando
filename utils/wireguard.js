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
const {
    allocateWireGuardIp,
    parseReservedList,
    markAllocated,
    releaseAllocation
} = require('./wireguardAllocation');
const {
    statusFilePath,
    readStatusFile,
    validateHostIdentity
} = require('./wireguardHostStatus');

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

            if (WG_SERVER_PUBLIC_KEY || livePublicKey) {
                return { publicKey: livePublicKey || WG_SERVER_PUBLIC_KEY, privateKey: null };
            }

            if (fs.existsSync(SERVER_PUBLIC_KEY_FILE)) {
                return { publicKey: fs.readFileSync(SERVER_PUBLIC_KEY_FILE, 'utf8').trim(), privateKey: null };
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

    writePeerFile({ routerId, publicKey, ip, presharedKey }) {
        if (!this.ensurePeersDir()) return false;
        if (!publicKey || !ip) return false;

        // Drop any previous descriptor for the same router on a different IP.
        try {
            for (const name of fs.readdirSync(WG_PEERS_DIR)) {
                if (!name.endsWith('.peer')) continue;
                const full = path.join(WG_PEERS_DIR, name);
                if (full === this.peerFilePath(ip)) continue;
                const [existingRouter] = fs.readFileSync(full, 'utf8').split('\t');
                if (existingRouter === String(routerId)) fs.unlinkSync(full);
            }
        } catch (e) { /* best effort */ }

        // Tab-separated: routerId, ip, publicKey, presharedKey
        const body = [
            String(routerId || ''),
            String(ip),
            String(publicKey),
            String(presharedKey || '')
        ].join('\t') + '\n';
        fs.writeFileSync(this.peerFilePath(ip), body, { mode: 0o600 });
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
            fs.writeFileSync(path.join(WG_PEERS_DIR, '.apply'), Date.now().toString(), { mode: 0o644 });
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
            return { success: true };
        } catch (error) {
            return { success: false, code: error.code || 'WG_PEER_APPLY_FAILED', message: error.message };
        }
    }

    // ── Remove a peer (drops descriptor + triggers watcher) ──

    async removePeerFromServer(routerPublicKey) {
        try {
            const hostIdentity = this.assertHostIdentity();
            if (!routerPublicKey) throw new Error('routerPublicKey is required');
            if (!this.ensurePeersDir()) throw new Error('Peers directory is unavailable');
            let removed = false;
            let removedIp = null;
            for (const name of fs.readdirSync(WG_PEERS_DIR)) {
                if (!name.endsWith('.peer')) continue;
                const full = path.join(WG_PEERS_DIR, name);
                const parts = fs.readFileSync(full, 'utf8').split('\t');
                if (parts[2] === routerPublicKey) {
                    fs.unlinkSync(full);
                    removedIp = parts[1];
                    removed = true;
                }
            }
            if (!removed) return { success: true, removed: false };
            if (!this.triggerApply()) throw new Error('Could not signal the host WireGuard watcher');
            const status = await this.waitForHostStatusAfter(hostIdentity.updatedAt);
            if ((status.allowedIps || []).map(String).some(ip => ip === removedIp || ip === `${removedIp}/32`)) {
                const error = new Error('Host watcher status still contains the revoked router tunnel IP');
                error.code = 'WG_PEER_REMOVAL_NOT_CONFIRMED';
                throw error;
            }
            return { success: true, removed };
        } catch (error) {
            return { success: false, code: error.code || 'WG_PEER_REMOVE_FAILED', message: error.message };
        }
    }

    // ── Get WireGuard status (runs on host via shared volume + status file) ──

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
                // The host watcher reports what wg0 is really bound to. Surface
                // a divergence with WG_PORT instead of silently generating router
                // scripts whose endpoint-port can never handshake.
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
                return {
                    ...base,
                    ...data,
                    reportedRunning: data.running === true,
                    running: identityVerified && data.running === true,
                    identityVerified,
                    identityErrorCode
                };
            }
        } catch (e) {
            const code = e.code || 'WG_HOST_STATUS_UNAVAILABLE';
            logger.warn(`WireGuard host status unavailable (${code})`);
            return { ...base, identityVerified: false, identityErrorCode: code, peers: [] };
        }

        return {
            running: false,
            interface: this.interfaceName,
            listenPort: this.listenPort,
            serverIp: this.serverIp,
            serverPublicIp: this.serverPublicIp,
            network: this.networkCidr,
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
        try {
            let runtimeStatus = null;
            try {
                const statusFile = getWGStatusFile();
                if (fs.existsSync(statusFile)) {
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
            } catch (e) { /* use database status if host status is unavailable */ }

            const [peers] = await db.execute(`
                SELECT router_id, router_name, wireguard_ip, wireguard_public_key, status, last_seen,
                       wireguard_configured, setup_status
                FROM mikrotiks
                WHERE wireguard_configured = 1 OR wireguard_ip IS NOT NULL
                ORDER BY wireguard_ip
            `);
            return {
                success: true,
                peers: peers.map(p => {
                    const handshake = Number(runtimeStatus?.peerHandshakes?.[p.wireguard_public_key]) || 0;
                    const handshakeIsFresh = handshake > 0 && (Date.now() / 1000 - handshake) <= 180;
                    // Heartbeat/active-peer counts do not prove a WireGuard
                    // session. Only a recent per-key handshake marks online.
                    const peerIsOnline = runtimeStatus?.running === true && handshakeIsFresh;
                    return {
                        routerId: p.router_id,
                        name: p.router_name,
                        wgIp: p.wireguard_ip,
                        publicKey: p.wireguard_public_key,
                        status: peerIsOnline ? 'online' : 'offline',
                        lastSeen: handshake > 0
                            ? new Date(handshake * 1000).toISOString()
                            : p.last_seen
                    };
                })
            };
        } catch (error) {
            logger.error(`WireGuard fleet status query failed (${error.code || 'WG_PEER_QUERY_FAILED'})`);
            return { success: false, code: error.code || 'WG_PEER_QUERY_FAILED', peers: [] };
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
