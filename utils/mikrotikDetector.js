// utils/mikrotikDetector.js
// Auto-detection system for MikroTik routers on local network
// Scans for MikroTik devices using ARP, DHCP, and network discovery

const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);
const fs = require('fs');
const db = require('../config/database');
const { connectRouterOS, validateRouterConnectionOptions } = require('./routerOSConnection');
const { decrypt, isEncrypted } = require('./encryption');

// Validate network input to prevent command injection
function sanitizeNetworkInput(input) {
    if (!input) return null;
    // Only allow valid IPv4 CIDR notation or single IPs: e.g. 192.168.1.0/24 or 10.0.0.1
    const cidrRegex = /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/;
    if (!cidrRegex.test(input)) return null;
    // Verify each octet is 0-255
    const parts = input.split('/')[0].split('.');
    if (!parts.every(o => { const n = parseInt(o, 10); return n >= 0 && n <= 255; })) return null;
    return input;
}

class MikrotikDetector {
    constructor() {
        this.detectedRouters = new Map();
        this.scanInterval = null;
        this.isScanning = false;
    }

    /**
     * Scan local network for MikroTik devices
     * Uses ARP table, DHCP leases, and port scanning
     */
    async scanForMikroTik(networkRange = null) {
        if (this.isScanning) {
            console.log('🔍 Scan already in progress...');
            return [];
        }

        this.isScanning = true;
        const detected = [];

        try {
            console.log('🔍 Scanning for MikroTik devices...');

            // Method 1: Check ARP table for MikroTik OUI
            const arpDevices = await this.scanArpTable();
            detected.push(...arpDevices);

            // Method 2: Check DHCP leases
            const dhcpDevices = await this.scanDhcpLeases();
            detected.push(...dhcpDevices);

            // Method 3: Scan common MikroTik API ports. When the caller does
            // not supply a range, use the host's own connected subnets —
            // otherwise this method never ran at all and LAN routers were
            // invisible unless someone typed a CIDR into the UI.
            let ranges = networkRange ? [networkRange] : [];
            if (!ranges.length) {
                try {
                    ranges = (await this.getNetworkInfo()).slice(0, 5)
                        .map(n => `${n.network}/${n.cidr}`);
                } catch (e) { ranges = []; }
            }
            for (const range of ranges) {
                try {
                    detected.push(...await this.scanPorts(range));
                } catch (e) {
                    console.warn(`⚠️ Port scan skipped for ${range}: ${e.message}`);
                }
            }

            // Method 4: Check for MikroTik via mDNS/Bonjour
            const mdnsDevices = await this.scanMdns();
            detected.push(...mdnsDevices);

            // Deduplicate by IP
            const uniqueDevices = this.deduplicateDevices(detected);

            // Enrich with MikroTik-specific info
            const enrichedDevices = await this.enrichDeviceInfo(uniqueDevices);

            // Store detected devices
            this.detectedRouters.clear();
            for (const device of enrichedDevices) {
                this.detectedRouters.set(device.ip, device);
            }

            console.log(`✅ Found ${enrichedDevices.length} MikroTik device(s)`);
            return enrichedDevices;

        } catch (error) {
            console.error('❌ Scan error:', error.message);
            return [];
        } finally {
            this.isScanning = false;
        }
    }

    /**
     * Scan ARP table for MikroTik MAC addresses
     * MikroTik OUI prefixes: 4C:5E:0C, 6C:3B:6B, 74:4D:28, etc.
     */
    async scanArpTable() {
        const devices = [];
        const mikrotikOuis = [
            '4c:5e:0c', '6c:3b:6b', '74:4d:28', 'b8:69:f4', 
            'cc:2d:21', 'd4:01:c3', 'e4:8d:8c', 'e8:bd:d1',
            '2c:c8:1b', '18:fd:74', '48:a9:8a', '64:d1:54'
        ];

        try {
            // Linux ARP table
            const { stdout } = await execPromise('arp -a 2>/dev/null || ip neigh show 2>/dev/null');
            const lines = stdout.split('\n').filter(l => l.trim());

            for (const line of lines) {
                // Parse ARP entry: IP (if) MAC type
                const match = line.match(/(\d+\.\d+\.\d+\.\d+)\s+\S+\s+([0-9a-fA-F:]{17})/);
                if (match) {
                    const [, ip, mac] = match;
                    const macLower = mac.toLowerCase();
                    
                    // Check if MAC matches MikroTik OUI
                    const isMikrotik = mikrotikOuis.some(oui => macLower.startsWith(oui));
                    
                    if (isMikrotik) {
                        devices.push({
                            ip,
                            mac,
                            source: 'arp',
                            isMikrotik: true,
                            confidence: 'high'
                        });
                    }
                }
            }

            // If running in the local workstation stack, also read the HOST
            // neighbour table (a plain file written by a host cron and
            // bind-mounted read-only at /host-arp) so the scan can see routers
            // plugged directly into this PC's LAN. Skipped when the file is
            // not mounted (e.g. cloud deployment). Handles both `ip neigh`
            // output and /proc/net/arp format.
            try {
                const hostArp = fs.readFileSync('/host-arp', 'utf8');
                const macRe = /^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/;
                const ipRe = /^(\d{1,3}\.){3}\d{1,3}$/;
                for (const line of hostArp.split('\n')) {
                    const tokens = line.trim().split(/\s+/);
                    if (tokens.length === 0 || tokens[0] === 'IP' || !ipRe.test(tokens[0])) continue;
                    const ip = tokens[0];
                    const mac = tokens.find(t => macRe.test(t));
                    if (mac && mikrotikOuis.some(oui => mac.toLowerCase().startsWith(oui))) {
                        devices.push({
                            ip,
                            mac,
                            source: 'arp',
                            isMikrotik: true,
                            confidence: 'high'
                        });
                    }
                }
            } catch (e) { /* /host-arp not mounted or unreadable — ignore */ }
        } catch (error) {
            // ARP scan failed, continue with other methods
        }

        return devices;
    }

    /**
     * Scan DHCP leases for MikroTik devices
     */
    async scanDhcpLeases() {
        const devices = [];

        try {
            // Check MikroTik-style DHCP leases (if running on MikroTik)
            const { stdout } = await execPromise(
                'cat /var/lib/dhcp/dhclient.leases 2>/dev/null | grep -E "lease|fixed-address|hardware" || true'
            );
            
            // Parse DHCP leases
            const lines = stdout.split('\n');
            let currentLease = {};
            
            for (const line of lines) {
                if (line.includes('lease {')) {
                    currentLease = {};
                } else if (line.includes('fixed-address')) {
                    const match = line.match(/fixed-address\s+([\d.]+)/);
                    if (match) currentLease.ip = match[1];
                } else if (line.includes('hardware ethernet')) {
                    const match = line.match(/hardware ethernet\s+([0-9a-fA-F:]+)/);
                    if (match) currentLease.mac = match[1];
                } else if (line.includes('}')) {
                    if (currentLease.ip && currentLease.mac) {
                        devices.push({
                            ...currentLease,
                            source: 'dhcp',
                            isMikrotik: false, // Will be verified later
                            confidence: 'medium'
                        });
                    }
                    currentLease = {};
                }
            }
        } catch (error) {
            // DHCP scan failed
        }

        return devices;
    }

    /**
     * Scan network range for MikroTik API port (8728)
     */
    async scanPorts(networkRange, port = 8728) {
        const devices = [];

        // Sanitize input to prevent command injection
        const cleanNetwork = sanitizeNetworkInput(networkRange);
        if (!cleanNetwork) {
            throw new Error('Invalid network range format. Use CIDR notation (e.g. 192.168.1.0/24)');
        }

        try {
            // Use nmap if available, otherwise fall back to ping sweep
            try {
                const { stdout } = await execPromise(
                    `nmap -p ${port} --open -T4 ${cleanNetwork} 2>/dev/null | grep -B1 "open" | grep -oE "[0-9]+\\.[0-9]+\\.[0-9]+\\.[0-9]+" || true`
                );
                
                const ips = stdout.split('\n').filter(ip => ip.trim());
                for (const ip of ips) {
                    devices.push({
                        ip: ip.trim(),
                        port,
                        source: 'port-scan',
                        isMikrotik: false, // Will be verified
                        confidence: 'high'
                    });
                }
            } catch (e) {
                // nmap not available, try ping sweep
                // Extract base network (e.g., 192.168.1 from 192.168.1.0/24)
                const baseNetwork = cleanNetwork.replace(/\/\d+$/, '').replace(/\.\d+$/, '');
                const { stdout } = await execPromise(
                    `for i in $(seq 1 254); do ping -c1 -W1 ${baseNetwork}.$i 2>/dev/null | grep "bytes from" | cut -d: -f1 | cut -d' ' -f4 & done; wait`
                );
                
                const ips = stdout.split('\n').filter(ip => ip.trim());
                for (const ip of ips) {
                    devices.push({
                        ip: ip.trim(),
                        source: 'ping-sweep',
                        isMikrotik: false,
                        confidence: 'low'
                    });
                }
            }
        } catch (error) {
            // Port scan failed
        }

        return devices;
    }

    /**
     * Scan for MikroTik via mDNS/Bonjour
     */
    async scanMdns() {
        const devices = [];

        try {
            // Check for MikroTik mDNS
            const { stdout } = await execPromise(
                'avahi-browse -a -t 2>/dev/null | grep -i mikrotik || true'
            );

            if (stdout.trim()) {
                const lines = stdout.split('\n');
                for (const line of lines) {
                    const ipMatch = line.match(/(\d+\.\d+\.\d+\.\d+)/);
                    if (ipMatch) {
                        devices.push({
                            ip: ipMatch[1],
                            source: 'mdns',
                            isMikrotik: true,
                            confidence: 'high'
                        });
                    }
                }
            }
        } catch (error) {
            // mDNS scan failed
        }

        return devices;
    }

    /**
     * Verify if a device is actually a MikroTik router
     * Tries to connect via API and get identity
     */
    async verifyMikrotik(ip, port = 8728, user, password) {
        try {
            validateRouterConnectionOptions({ host: ip, port, user, password });
        } catch (_) {
            return { isMikrotik: false, credentialsRequired: true };
        }
        let conn;
        try {
            const apiPort = parseInt(port, 10);
            conn = await connectRouterOS({
                host: ip, user, password, port: apiPort, timeout: 3, connectTimeoutMs: 4000
            });
            const [identity] = await conn.write('/system/identity/print');
            const [resource] = await conn.write('/system/resource/print');
            try { conn.close(); } catch (e) {}

            return {
                isMikrotik: true,
                identity: identity.name,
                model: resource['board-name'],
                firmware: resource.version,
                uptime: resource.uptime
            };
        } catch (error) {
            try { if (conn) conn.close(); } catch (e) {}
            const msg = String((error && error.message) || error);
            const looksLikeAuth = /login|password|not enough|permission|auth/i.test(msg);
            if (looksLikeAuth) {
                return { isMikrotik: true, authFailed: true };
            }
            return { isMikrotik: false };
        }
    }

    /**
     * Probe a device without treating "authentication rejected" as "not a
     * MikroTik". Try only the credentials explicitly supplied by an admin; do
     * not brute-force factory defaults or return router credentials to callers.
     */
    async probeMikrotik(ip, user, password) {
        try {
            validateRouterConnectionOptions({ host: ip, port: 8728, user, password });
        } catch (_) {
            return { isMikrotik: false, credentialsRequired: true };
        }
        let authFailed = false;

        for (const port of [8728, 8729]) {
            const primary = await this.verifyMikrotik(ip, port, user, password);
            if (primary.isMikrotik && !primary.authFailed) {
                return { ...primary, port, credentialsFound: true };
            }
            if (primary.authFailed) authFailed = true;
        }

        return authFailed
            ? { isMikrotik: true, authFailed: true, portsTried: [8728, 8729] }
            : { isMikrotik: false };
    }

    /** Cheap TCP reachability check (used before a slow API probe). */
    tcpOpen(host, port, timeout = 1500) {
        return new Promise((resolve) => {
            const net = require('net');
            const socket = net.connect({ host, port });
            let done = false;
            const finish = (result) => {
                if (done) return;
                done = true;
                try { socket.destroy(); } catch (e) {}
                resolve(result);
            };
            socket.setTimeout(timeout);
            socket.once('connect', () => finish(true));
            socket.once('timeout', () => finish(false));
            socket.once('error', () => finish(false));
        });
    }

    /**
     * Registered routers reachable over the WireGuard tunnel. They are not on
     * the local LAN, so ARP/DHCP/mDNS can never see them — but the portal must
     * still list them as detected/managed.
     */
    async getTunnelDevices() {
            const [rows] = await db.execute(
            `SELECT router_id, router_name, wireguard_ip, model, firmware_version, port, user, password
               FROM mikrotiks WHERE wireguard_ip IS NOT NULL AND wireguard_ip != ''`
        );
        const devices = [];
        for (const r of rows) {
            let live = null;
            const storedPassword = r.password && isEncrypted(r.password) ? decrypt(r.password) : r.password;
            if (r.user && storedPassword && await this.tcpOpen(r.wireguard_ip, r.port || 8728)) {
                live = await this.verifyMikrotik(r.wireguard_ip, r.port || 8728, r.user, storedPassword);
            }
            devices.push({
                ip: r.wireguard_ip,
                mac: null,
                port: 8728,
                source: 'tunnel',
                confidence: live && live.isMikrotik ? 'high' : 'low',
                isMikrotik: !!(live && live.isMikrotik),
                identity: (live && live.identity) || r.router_name || r.router_id,
                model: (live && live.model) || r.model || null,
                firmware: (live && live.firmware) || r.firmware_version || null,
                inDatabase: true,
                existingRouter: { router_id: r.router_id, router_name: r.router_name },
                candidate: !live || !live.isMikrotik,
                needsCredentials: !live || !!live.credentialsRequired || !!live.authFailed
            });
        }
        return devices;
    }

    /**
     * Enrich device info with MikroTik details
     */
    async enrichDeviceInfo(devices) {
        const enriched = [];

        for (const device of devices) {
            // If not sure it's MikroTik, verify it. A rejected login is still
            // proof that the device is a RouterOS box — keep it in the results
            // with needsCredentials so the operator can supply the password.
            // Check if already in database (LAN host or assigned tunnel IP)
            const [existing] = await db.execute(
                `SELECT router_id, router_name, setup_status, port, user, password FROM mikrotiks
                  WHERE host = ? OR wireguard_ip = ? LIMIT 1`,
                [device.ip, device.ip]
            );

            if (existing.length) {
                const storedPassword = existing[0].password && isEncrypted(existing[0].password)
                    ? decrypt(existing[0].password) : existing[0].password;
                const verification = existing[0].user && storedPassword
                    ? await this.probeMikrotik(device.ip, existing[0].user, storedPassword)
                    : { credentialsRequired: true };
                if (verification.isMikrotik) Object.assign(device, verification);
                if (verification.authFailed || verification.credentialsRequired) device.needsCredentials = true;
            } else {
                // Discovery is unauthenticated: keep the candidate visible for
                // manual credential entry instead of trying factory defaults.
                device.needsCredentials = true;
                device.candidate = true;
            }

            device.inDatabase = existing.length > 0;
            device.existingRouter = existing.length
                ? { router_id: existing[0].router_id, router_name: existing[0].router_name, setup_status: existing[0].setup_status }
                : null;

            enriched.push(device);
        }

        return enriched;
    }

    /**
     * Deduplicate devices by IP address
     */
    deduplicateDevices(devices) {
        const seen = new Map();
        
        for (const device of devices) {
            if (!seen.has(device.ip)) {
                seen.set(device.ip, device);
            } else {
                // Merge info from duplicate
                const existing = seen.get(device.ip);
                if (device.confidence === 'high' && existing.confidence !== 'high') {
                    seen.set(device.ip, device);
                }
            }
        }

        return Array.from(seen.values());
    }

    /**
     * Get all detected routers
     */
    getDetected() {
        return Array.from(this.detectedRouters.values());
    }

    /**
     * Get router by IP
     */
    getByIp(ip) {
        return this.detectedRouters.get(ip) || null;
    }

    /**
     * Start periodic scanning
     */
    startAutoScan(intervalMs = 30000) {
        if (this.scanInterval) {
            clearInterval(this.scanInterval);
        }

        // Initial scan
        this.scanForMikroTik();

        // Periodic scan
        this.scanInterval = setInterval(() => {
            this.scanForMikroTik();
        }, intervalMs);

        console.log(`✅ Auto-scan started (interval: ${intervalMs}ms)`);
    }

    /**
     * Stop auto scanning
     */
    stopAutoScan() {
        if (this.scanInterval) {
            clearInterval(this.scanInterval);
            this.scanInterval = null;
            console.log('⏹️ Auto-scan stopped');
        }
    }

    /**
     * Get network interface info for scanning
     */
    async getNetworkInfo() {
        try {
            const { stdout } = await execPromise('ip -4 addr show | grep -E "inet " | grep -v "127.0.0.1"');
            const interfaces = [];
            
            const lines = stdout.split('\n').filter(l => l.trim());
            for (const line of lines) {
                const match = line.match(/inet\s+([\d.]+)\/(\d+)\s+.*\s+(\S+)/);
                if (match) {
                    const [, ip, cidr, iface] = match;
                    // Calculate network range
                    const parts = ip.split('.');
                    const network = parts.slice(0, 3).join('.') + '.0';
                    interfaces.push({
                        interface: iface,
                        ip,
                        cidr: parseInt(cidr),
                        network,
                        range: `${parts[0]}.${parts[1]}.${parts[2]}.1-254`
                    });
                }
            }

            return interfaces;
        } catch (error) {
            return [];
        }
    }
}

module.exports = new MikrotikDetector();
