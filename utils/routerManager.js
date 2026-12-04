// utils/routerManager.js
// Router lifecycle manager: register, configure (hotspot/DHCP/DNS/NAT/RADIUS), verify
const db = require('../config/database');
const mikrotikService = require('./mikrotik');
const logger = require('./logger');
const { encrypt } = require('./encryption');

const DEFAULT_HOTSPOT_INTERFACE = 'wlan1';
const DEFAULT_HOTSPOT_IP = process.env.HOTSPOT_IP || '10.5.50.1';
const DEFAULT_HOTSPOT_NET = process.env.HOTSPOT_SUBNET || '10.5.50.0';
const DEFAULT_SSID = 'HotBando-Free-WiFi';

function routerWhere(routerID) {
    const isNumericId = /^\d+$/.test(String(routerID));
    return {
        clause: isNumericId ? 'id = ?' : 'router_id = ?',
        value: isNumericId ? parseInt(routerID) : routerID
    };
}

/**
 * Register (or update) a router in the database
 */
async function addRouter({ routerID, routerName, host, port = 8728, user = 'admin', password = 'admin', ssid = DEFAULT_SSID }) {
    try {
        if (!routerID || !host) {
            return { success: false, message: 'Router ID and host are required' };
        }

        const encryptedPassword = encrypt(password);
        const [existing] = await db.execute(
            'SELECT id FROM mikrotiks WHERE router_id = ?',
            [routerID]
        );

        if (existing.length > 0) {
            await db.execute(
                `UPDATE mikrotiks SET
                    router_name = ?, host = ?, port = ?, \`user\` = ?, password = ?, ssid = ?
                WHERE router_id = ?`,
                [routerName || `Router-${routerID}`, host, port, user, encryptedPassword, ssid, routerID]
            );
            return { success: true, message: 'Router updated', data: { routerID, routerName: routerName || `Router-${routerID}` } };
        }

        const [result] = await db.execute(
            `INSERT INTO mikrotiks (router_id, router_name, host, port, \`user\`, password, ssid, status, setup_status, setup_step)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'offline', 'pending', 1)`,
            [routerID, routerName || `Router-${routerID}`, host, port, user, encryptedPassword, ssid]
        );

        return {
            success: true,
            message: 'Router registered successfully',
            data: { id: result.insertId, routerID, routerName: routerName || `Router-${routerID}` }
        };
    } catch (error) {
        logger.error('addRouter error:', error.message);
        return { success: false, message: error.message };
    }
}

/**
 * Configure a router with hotspot, DHCP, DNS, NAT, walled garden and RADIUS
 */
async function configureRouter(routerID, options = {}) {
    const {
        serverIP,
        radiusSecret = process.env.RADIUS_SECRET || '',
        hotspotInterface = DEFAULT_HOTSPOT_INTERFACE,
        hotspotIP = DEFAULT_HOTSPOT_IP,
        hotspotNet = DEFAULT_HOTSPOT_NET,
        ssid = DEFAULT_SSID,
        routerName
    } = options;

    if (!serverIP) {
        return { success: false, message: 'Server IP is required for RADIUS configuration' };
    }

    // HOTSPOT_SUBNET is often configured as "10.5.50.0" (no prefix).
    const hotspotCidr = String(hotspotNet || '').includes('/')
        ? String(hotspotNet)
        : `${hotspotNet || '10.5.50.0'}/24`;
    const [hotspotNetBase, hotspotPrefixLen = '24'] = hotspotCidr.split('/');
    const hotspotNetPrefix = hotspotNetBase.replace(/\.\d+$/, '');

    let conn;
    try {
        conn = await mikrotikService.getRouterConnection(routerID);
    } catch (error) {
        return { success: false, message: 'Cannot connect to router: ' + error.message };
    }

    const executed = [];
    const failed = [];

    async function run(label, command, params = []) {
        try {
            await conn.write(command, params);
            executed.push(label);
            logger.info(`✅ ${label} on ${routerID}`);
        } catch (error) {
            failed.push({ label, error: error.message });
            logger.error(`❌ ${label} on ${routerID}: ${error.message}`);
        }
    }

    // Make managed resources converge on retries: update exactly one matching
    // resource, create it if absent, and fail safely on ambiguous duplicates.
    async function ensure(label, menu, matchesResource, params = [], conflictsWithManagedIdentity = () => false) {
        try {
            const rows = await conn.write(`${menu}/print`);
            const matches = rows.filter(matchesResource);
            if (matches.length > 1) {
                throw new Error(`Multiple existing resources match managed ${menu} identity`);
            }
            if (matches.length === 0 && rows.some(conflictsWithManagedIdentity)) {
                throw new Error(`An unmanaged ${menu} resource conflicts with the requested HotBando identity`);
            }
            if (matches.length === 1) {
                if (!matches[0]['.id']) throw new Error(`Matching ${menu} resource has no RouterOS id`);
                await conn.write(`${menu}/set`, [`=.id=${matches[0]['.id']}`, ...params]);
                executed.push(`${label} (updated)`);
            } else {
                await conn.write(`${menu}/add`, params);
                executed.push(`${label} (created)`);
            }
        } catch (error) {
            failed.push({ label, error: error.message });
            logger.error(`❌ ${label} on ${routerID}: ${error.message}`);
        }
    }

    // Resolve legacy wlan* and RouterOS 7 wifi* radios. If the configured
    // hotspot interface is a bridge, keep it and still update the first radio.
    const interfaces = await conn.write('/interface/print');
    const requestedInterface = interfaces.find(item => item.name === hotspotInterface);
    let radioRows = [];
    try {
        radioRows = await conn.write('/interface/wireless/print');
    } catch (error) {
        if (!(error && error.code === 'HB-MIKROTIK-WRITE-FAILED')) throw error;
        radioRows = await conn.write('/interface/wifi/print');
    }
    const selectedRadio = radioRows.find(item => item.name === hotspotInterface) || radioRows[0] || null;
    const wirelessInterface = selectedRadio?.name || hotspotInterface;
    let hotspotIface = requestedInterface ? hotspotInterface : wirelessInterface;

    // A hotspot on a bridge port is bypassed by the bridge. Resolve the radio's
    // containing bridge unless the operator explicitly selected a bridge.
    if (!requestedInterface || requestedInterface.type !== 'bridge') {
        try {
            const ports = await conn.write('/interface/bridge/port/print');
            const port = ports.find(item => item.interface === wirelessInterface);
            if (port && port.bridge) {
                hotspotIface = port.bridge;
                logger.info(`ℹ️ ${wirelessInterface} is bridged; using ${hotspotIface} for the hotspot`);
            }
        } catch (error) {
            if (!(error && error.code === 'HB-MIKROTIK-WRITE-FAILED')) throw error;
            // No bridge menu / package on this RouterOS version.
        }
    }

    // Update setup progress
    const w = routerWhere(routerID);
    await db.execute(
        `UPDATE mikrotiks SET setup_status = "configuring", setup_step = 3 WHERE ${w.clause}`,
        [w.value]
    );

    // 1. System identity
    if (routerName) {
        await run('Set identity', '/system/identity/set', [`=name=${routerName}`]);
    }

    // 2. Hotspot IP address on the interface
    await ensure('Ensure hotspot IP address', '/ip/address', item =>
        item.address === `${hotspotIP}/${hotspotPrefixLen}`, [
        `=address=${hotspotIP}/${hotspotPrefixLen}`,
        `=interface=${hotspotIface}`,
        `=comment=hotbando-hotspot`
    ]);

    // 3. DHCP pool + server + network
    await ensure('Ensure DHCP pool', '/ip/pool', item => item.name === 'hotbando-pool', [
        `=name=hotbando-pool`,
        `=ranges=${hotspotNetPrefix}.100-${hotspotNetPrefix}.200`
    ]);
    await ensure('Ensure DHCP network', '/ip/dhcp-server/network', item => item.address === hotspotCidr, [
        `=address=${hotspotCidr}`,
        `=gateway=${hotspotIP}`,
        `=dns-server=${hotspotIP}`
    ]);
    await ensure('Ensure DHCP server', '/ip/dhcp-server', item => item.name === 'hotbando-dhcp', [
        `=name=hotbando-dhcp`,
        `=interface=${hotspotIface}`,
        `=address-pool=hotbando-pool`,
        `=disabled=no`
    ]);

    // 4. DNS
    await run('Set DNS servers', '/ip/dns/set', [
        `=servers=1.1.1.1,8.8.8.8`,
        `=allow-remote-requests=yes`
    ]);

    // 4b. Captive-portal detection hosts -> hotspot gateway. Keep these OUT of
    // the walled garden so the phone's probe is intercepted and the OS opens
    // the portal instead of deciding that the internet already works.
    const captiveHosts = [
        'connectivitycheck.gstatic.com',
        'connectivitycheck.android.com',
        'captive.apple.com',
        'msftconnecttest.com',
        'www.msftconnecttest.com',
        'msftncsi.com',
        'www.msftncsi.com',
        'detectportal.firefox.com',
        'nmcheck.gnome.org'
    ];
    for (const host of captiveHosts) {
        await ensure(`Ensure captive DNS ${host}`, '/ip/dns/static', item =>
            item.name === host && item.comment === 'HotBando captive', [
            `=name=${host}`,
            `=address=${hotspotIP}`,
            `=ttl=1m`,
            `=comment=HotBando captive`
        ]);
    }

    // Force every client DNS query through the router so the entries above are
    // actually used (clients otherwise keep using the upstream DNS from DHCP).
    await ensure('Redirect DNS (UDP)', '/ip/firewall/nat', item =>
        item.comment === 'HotBando dns' && item.chain === 'dstnat' && item.protocol === 'udp', [
        `=chain=dstnat`,
        `=protocol=udp`,
        `=dst-port=53`,
        `=in-interface=${hotspotIface}`,
        `=action=redirect`,
        `=to-ports=53`,
        `=comment=HotBando dns`
    ]);
    await ensure('Redirect DNS (TCP)', '/ip/firewall/nat', item =>
        item.comment === 'HotBando dns' && item.chain === 'dstnat' && item.protocol === 'tcp', [
        `=chain=dstnat`,
        `=protocol=tcp`,
        `=dst-port=53`,
        `=in-interface=${hotspotIface}`,
        `=action=redirect`,
        `=to-ports=53`,
        `=comment=HotBando dns`
    ]);
    // DNS from unauthorized clients must reach the router itself.
    await ensure('Accept DNS (UDP)', '/ip/firewall/filter', item =>
        item.comment === 'HotBando DNS' && item.chain === 'input' && item.protocol === 'udp', [
        `=chain=input`,
        `=protocol=udp`,
        `=dst-port=53`,
        `=in-interface=${hotspotIface}`,
        `=action=accept`,
        `=place-before=0`,
        `=comment=HotBando DNS`
    ]);
    await ensure('Accept DNS (TCP)', '/ip/firewall/filter', item =>
        item.comment === 'HotBando DNS' && item.chain === 'input' && item.protocol === 'tcp', [
        `=chain=input`,
        `=protocol=tcp`,
        `=dst-port=53`,
        `=in-interface=${hotspotIface}`,
        `=action=accept`,
        `=place-before=0`,
        `=comment=HotBando DNS`
    ]);

    // 5. Hotspot server + profile
    await ensure('Ensure hotspot server', '/ip/hotspot', item =>
        item.name === 'hotspot1' && (
            item.comment === 'HotBando manager' ||
            (item.interface === hotspotIface && item['address-pool'] === 'hotbando-pool')
        ), [
        `=name=hotspot1`,
        `=interface=${hotspotIface}`,
        `=address-pool=hotbando-pool`,
        `=addresses-per-mac=1`,
        `=disabled=no`,
        `=comment=HotBando manager`
    ], item => item.name === 'hotspot1');
    // Resolve the profile id via the API (no "[find ...]" expressions).
    let hotspotProfileId = null;
    try {
        const hotspots = await conn.write('/ip/hotspot/print');
        const activeHotspot = hotspots.find(item => item.name === 'hotspot1' && item.disabled !== 'true') ||
            hotspots.find(item => item.disabled === 'false' || item.disabled === false);
        const profiles = await conn.write('/ip/hotspot/profile/print');
        const prof = profiles.find(p => activeHotspot && p.name === activeHotspot.profile) ||
            profiles.find(p => p.default === 'true' || p.default === true) || profiles[0];
        if (prof) hotspotProfileId = prof['.id'];
    } catch (e) { /* ignore */ }
    if (hotspotProfileId) {
        await run('Enable hotspot RADIUS in profile', '/ip/hotspot/profile/set', [
            `=.id=${hotspotProfileId}`,
            `=use-radius=yes`,
            `=html-directory=hotspot`,
            `=radius-accounting=yes`,
            `=radius-interim-update=30s`,
            `=login-by=http-pap,http-chap,mac`
        ]);
        // Disable any free trial period (property name differs between RouterOS
        // versions, so try both and ignore failures).
        for (const prop of ['trial-uptime-limit', 'trial-uptime']) {
            try {
                await conn.write('/ip/hotspot/profile/set', [`=.id=${hotspotProfileId}`, `=${prop}=0s`]);
            } catch (e) { /* not supported on this RouterOS version */ }
        }
    }

    // Local user profiles referenced when a portal user is authorised.
    const localProfiles = [
        ['hotbando-free', '3M/3M 512K/512K 2000/2000', '30m', '2h'],
        ['hotbando-paid', '12M/12M 1M/1M 5000/5000', '1h', '24h'],
        ['hotbando-vip', '50M/50M 5M/5M 10000/10000', '2h', '168h']
    ];
    try {
        const existingProfiles = await conn.write('/ip/hotspot/user/profile/print');
        for (const [name, rateLimit, idleTimeout, sessionTimeout] of localProfiles) {
            const existing = existingProfiles.filter(p => p.name === name);
            if (existing.length > 1) throw new Error(`Duplicate managed user profile: ${name}`);
            const params = [
                `=name=${name}`,
                `=rate-limit=${rateLimit}`,
                `=idle-timeout=${idleTimeout}`,
                `=session-timeout=${sessionTimeout}`,
                `=comment=HotBando ${name.replace('hotbando-', '')}`
            ];
            if (existing.length) {
                await conn.write('/ip/hotspot/user/profile/set', [`=.id=${existing[0]['.id']}`, ...params]);
            } else {
                await conn.write('/ip/hotspot/user/profile/add', params);
            }
        }
    } catch (e) { /* ignore */ }

    // 6. Firewall: NAT masquerade + walled garden
    await ensure('Ensure NAT masquerade', '/ip/firewall/nat', item =>
        item.chain === 'srcnat' && item.action === 'masquerade' && item['src-address'] === hotspotCidr, [
        `=chain=srcnat`,
        `=src-address=${hotspotCidr}`,
        `=action=masquerade`,
        `=comment=HotBando masquerade`
    ]);

    // The portal host (and bare server IP) must be reachable before login.
    const portalHost = (() => {
        try {
            return new URL(process.env.PUBLIC_BASE_URL || process.env.APP_URL || `https://${process.env.SERVER_PUBLIC_HOST || 'hotbandowifi.online'}`).hostname;
        } catch (e) {
            return process.env.SERVER_PUBLIC_HOST || 'hotbandowifi.online';
        }
    })();
    const serverIp = process.env.SERVER_PUBLIC_IP || '';
    const portalHosts = [portalHost];
    if (!/^www\./i.test(portalHost)) portalHosts.push(`www.${portalHost}`);
    for (const host of portalHosts) {
        await ensure(`Allow portal host ${host}`, '/ip/hotspot/walled-garden', item =>
            item['dst-host'] === host && item.action === 'allow', [
            `=dst-host=${host}`,
            `=action=allow`,
            `=comment=HotBando portal`
        ]);
    }
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(serverIp)) {
        // IP-based walled-garden entries use a separate menu and action=accept.
        await ensure('Allow portal IP', '/ip/hotspot/walled-garden/ip', item =>
            item['dst-address'] === serverIp && item.action === 'accept', [
            `=dst-address=${serverIp}`,
            `=action=accept`,
            `=comment=HotBando portal`
        ]);
    }
    await ensure('Allow DNS (UDP)', '/ip/hotspot/walled-garden/ip', item =>
        item.protocol === 'udp' && item['dst-port'] === '53' && item.action === 'accept', [
        `=protocol=udp`,
        `=dst-port=53`,
        `=action=accept`,
        `=comment=HotBando DNS`
    ]);
    await ensure('Allow DNS (TCP)', '/ip/hotspot/walled-garden/ip', item =>
        item.protocol === 'tcp' && item['dst-port'] === '53' && item.action === 'accept', [
        `=protocol=tcp`,
        `=dst-port=53`,
        `=action=accept`,
        `=comment=HotBando DNS`
    ]);

    // 7. RADIUS server pointing to HotBando
    if (serverIP && radiusSecret) {
        await ensure('Ensure RADIUS server', '/radius', item =>
            item.service === 'hotspot' && item.address === serverIP, [
            `=service=hotspot`,
            `=address=${serverIP}`,
            `=secret=${radiusSecret}`,
            `=src-address=0.0.0.0`,
            `=timeout=3000ms`
        ]);
        await run('Enable RADIUS incoming', '/radius/incoming/set', [
            `=accept=yes`,
            `=port=1813`
        ]);
    }

    // 8. Wireless SSID (radio interface, not the bridge)
    //    RouterOS 6 exposes /interface/wireless; RouterOS 7 hAP ax uses
    //    /interface/wifi (wifi1, wifi2, ...). Try both so neither is missed.
    try {
        await conn.write('/interface/wireless/set', [
            `=.id=${wirelessInterface}`,
            `=ssid=${ssid}`,
            `=mode=ap-bridge`,
            `=disabled=no`
        ]);
        executed.push('Set wireless SSID (legacy)');
    } catch (e) {
        try {
            await conn.write('/interface/wifi/set', [
                `=.id=${wirelessInterface}`,
                `=ssid=${ssid}`,
                `=disabled=no`
            ]);
            executed.push('Set wireless SSID (RouterOS 7)');
        } catch (e2) {
            failed.push({ label: 'Set wireless SSID', error: e2.message });
            logger.error(`❌ Set wireless SSID on ${routerID}: ${e2.message}`);
        }
    }

    const success = failed.length === 0;
    // Configuration commands only mean that writes completed. The caller must
    // run verifyConfiguration before this router can be marked configured.
    await db.execute(
        `UPDATE mikrotiks SET ssid = ?, setup_status = ?, setup_step = ? WHERE ${w.clause}`,
        [ssid, success ? 'configuring' : 'failed', success ? 5 : 3, w.value]
    );

    return {
        success,
        message: success
            ? 'Router setup commands completed; verification required'
            : `Configuration incomplete: ${failed.length} command(s) failed`,
        config: {
            serverIP,
            radiusSecretConfigured: !!(serverIP && radiusSecret),
            hotspotInterface: hotspotIface,
            wifiInterface: wirelessInterface,
            hotspotIP,
            hotspotNet,
            ssid
        },
        executed,
        failed
    };
}

/**
 * Verify a router's configuration status
 */
async function verifyConfiguration(routerID, options = {}) {
    const checks = {
        hotspotServer: 'unknown',
        dhcp: 'unknown',
        radius: 'unknown',
        radiusProfile: 'unknown',
        accounting: 'unknown',
        nat: 'unknown',
        wanRoute: 'unknown',
        wifi: 'unknown'
    };

    let conn = null;
    let activeHotspotServer = null;
    try {
        conn = await mikrotikService.getRouterConnection(routerID);
    } catch (error) {
        return { configured: false, message: 'Router offline: ' + error.message, checks };
    }

    // Check hotspot server
    try {
        const hotspots = await conn.write('/ip/hotspot/print');
        activeHotspotServer = hotspots.find(h => h.disabled === 'false' || h.disabled === false) || null;
        checks.hotspotServer = activeHotspotServer ? 'ok' : 'not_configured';
    } catch (e) {
        checks.hotspotServer = 'error';
    }

    // Check DHCP server
    try {
        const dhcp = await conn.write('/ip/dhcp-server/print');
        const server = dhcp.find(item => item.name === 'hotbando-dhcp' && (item.disabled === 'false' || item.disabled === false));
        checks.dhcp = server ? 'ok' : 'not_configured';
    } catch (e) {
        checks.dhcp = 'error';
    }

    // Check RADIUS
    try {
        const radius = await conn.write('/radius/print');
        const radiusServer = radius.find(r =>
            (r.service === 'hotspot' || (r.service || '').includes('hotspot')) &&
            (!options.serverIP || r.address === options.serverIP)
        );
        checks.radius = radiusServer ? 'ok' : 'not_configured';
    } catch (e) {
        checks.radius = 'error';
    }

    try {
        const profiles = await conn.write('/ip/hotspot/profile/print');
        const radiusProfile = activeHotspotServer
            ? profiles.find(profile => profile.name === activeHotspotServer.profile)
            : null;
        const useRadius = radiusProfile && (radiusProfile['use-radius'] === 'true' || radiusProfile['use-radius'] === true);
        checks.radiusProfile = useRadius ? 'ok' : 'not_configured';
        const accountingEnabled = radiusProfile &&
            (radiusProfile['radius-accounting'] === 'true' || radiusProfile['radius-accounting'] === true) &&
            !!radiusProfile['radius-interim-update'] &&
            !['0s', '00:00:00'].includes(String(radiusProfile['radius-interim-update']));
        checks.accounting = accountingEnabled ? 'ok' : 'not_configured';
    } catch (e) {
        checks.radiusProfile = 'error';
        checks.accounting = 'error';
    }

    try {
        const nat = await conn.write('/ip/firewall/nat/print');
        const masquerade = nat.find(rule =>
            rule.chain === 'srcnat' && rule.action === 'masquerade' &&
            (!options.hotspotCidr || rule['src-address'] === options.hotspotCidr)
        );
        checks.nat = masquerade ? 'ok' : 'not_configured';
    } catch (e) {
        checks.nat = 'error';
    }

    // Preserve operator-managed WAN configuration; do not guess an address or
    // gateway. Require an enabled default route before declaring setup ready.
    try {
        const routes = await conn.write('/ip/route/print');
        const defaultRoute = routes.find(route =>
            route['dst-address'] === '0.0.0.0/0' &&
            route.disabled !== 'true' && route.disabled !== true &&
            route.active !== 'false' && route.active !== false &&
            !!route.gateway
        );
        checks.wanRoute = defaultRoute ? 'ok' : 'not_configured';
    } catch (e) {
        checks.wanRoute = 'error';
    }

    // Check wireless (RouterOS 6 /interface/wireless or RouterOS 7 /interface/wifi)
    try {
        const wireless = await conn.write('/interface/wireless/print');
        const wlan = wireless.find(w =>
            (!options.wifiInterface || w.name === options.wifiInterface) &&
            (w.disabled === 'false' || w.disabled === false) &&
            (!options.ssid || w.ssid === options.ssid)
        );
        checks.wifi = wlan ? 'ok' : 'not_configured';
    } catch (e) {
        try {
            const wifi = await conn.write('/interface/wifi/print');
            const radio = wifi.find(w =>
                (!options.wifiInterface || w.name === options.wifiInterface) &&
                (w.disabled === 'false' || w.disabled === false) &&
                (!options.ssid || w.ssid === options.ssid || w['configuration.ssid'] === options.ssid)
            );
            checks.wifi = radio ? 'ok' : 'not_configured';
        } catch (e2) {
            checks.wifi = 'error';
        }
    }

    const requiredChecks = ['hotspotServer', 'dhcp', 'radius', 'radiusProfile', 'accounting', 'nat', 'wanRoute'];
    if (options.requireWifi) requiredChecks.push('wifi');
    const configured = requiredChecks.every(name => checks[name] === 'ok');

    // Persist verified status
    if (configured) {
        const w = routerWhere(routerID);
        await db.execute(
            `UPDATE mikrotiks SET setup_status = "configured", setup_step = 6, setup_completed_at = COALESCE(setup_completed_at, NOW()), status = "online" WHERE ${w.clause}`,
            [w.value]
        );
    }

    return { configured, checks };
}

module.exports = {
    addRouter,
    configureRouter,
    verifyConfiguration
};
