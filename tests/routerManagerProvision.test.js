jest.mock('../config/database', () => ({ execute: jest.fn(async () => [[]]) }));
jest.mock('../utils/mikrotik', () => ({ getRouterConnection: jest.fn() }));
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
jest.mock('../utils/encryption', () => ({ encrypt: value => `enc:${value}` }));

const db = require('../config/database');
const mikrotikService = require('../utils/mikrotik');
const routerManager = require('../utils/routerManager');

function makeConnection(write) {
    return {
        write: jest.fn(write || (command => {
            if (command === '/ip/hotspot/print') return Promise.resolve([{ name: 'hotspot1', '.id': '*hs1', interface: 'wlan1', 'address-pool': 'hotbando-pool', profile: 'default', disabled: 'false' }]);
            if (command === '/ip/hotspot/profile/print') return Promise.resolve([{ name: 'default', '.id': '*1', default: 'true' }]);
            if (command === '/ip/hotspot/user/profile/print') return Promise.resolve([]);
            return Promise.resolve([]);
        }))
    };
}

describe('router manager configuration evidence', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mikrotikService.getRouterConnection.mockResolvedValue(makeConnection());
    });

    test('partial RouterOS command failure is not reported as successful configuration', async () => {
        const conn = makeConnection((command, params = []) => {
            if (command === '/ip/firewall/nat/add' && params.includes('=action=masquerade')) {
                return Promise.reject(new Error('masquerade write failed'));
            }
            if (command === '/ip/hotspot/print') return Promise.resolve([{ name: 'hotspot1', '.id': '*hs1', interface: 'wlan1', 'address-pool': 'hotbando-pool', profile: 'default', disabled: 'false' }]);
            if (command === '/ip/hotspot/profile/print') return Promise.resolve([{ name: 'default', '.id': '*1', default: 'true' }]);
            if (command === '/ip/hotspot/user/profile/print') return Promise.resolve([]);
            return Promise.resolve([]);
        });
        mikrotikService.getRouterConnection.mockResolvedValue(conn);

        const result = await routerManager.configureRouter('router-1', {
            serverIP: '10.7.0.1', radiusSecret: 'test-secret'
        });

        expect(result.success).toBe(false);
        expect(result.failed.some(item => item.label === 'Ensure NAT masquerade')).toBe(true);
        const profileWrite = conn.write.mock.calls.find(([command]) => command === '/ip/hotspot/profile/set');
        expect(profileWrite[1]).toEqual(expect.arrayContaining([
            '=use-radius=yes', '=radius-accounting=yes', '=radius-interim-update=30s',
            '=login-by=http-pap,http-chap,mac'
        ]));
        expect(db.execute).toHaveBeenLastCalledWith(
            expect.stringContaining('setup_status = ?, setup_step = ?'),
            ['HotBando-Free-WiFi', 'failed', 3, 'router-1']
        );
    });

    test('successful writes remain configuring until independent verification succeeds', async () => {
        const result = await routerManager.configureRouter('router-1', {
            serverIP: '10.7.0.1', radiusSecret: 'test-secret'
        });

        expect(result.success).toBe(true);
        expect(db.execute).toHaveBeenLastCalledWith(
            expect.stringContaining('setup_status = ?, setup_step = ?'),
            ['HotBando-Free-WiFi', 'configuring', 5, 'router-1']
        );
    });

    test('RouterOS 7 wifi1 is selected when the legacy wlan1 menu is absent', async () => {
        const conn = makeConnection(async (command, params = []) => {
            if (command === '/interface/print') return [{ name: 'wifi1', type: 'wifi' }, { name: 'bridge-hotbando', type: 'bridge' }];
            if (command === '/interface/wireless/print') return Promise.reject(Object.assign(new Error('unknown menu'), { code: 'HB-MIKROTIK-WRITE-FAILED' }));
            if (command === '/interface/wifi/print') return [{ name: 'wifi1', disabled: 'false', ssid: 'Old' }];
            if (command === '/interface/bridge/port/print') return [{ interface: 'wifi1', bridge: 'bridge-hotbando' }];
            if (command === '/interface/wireless/set') return Promise.reject(Object.assign(new Error('unknown menu'), { code: 'HB-MIKROTIK-WRITE-FAILED' }));
            if (command === '/ip/hotspot/print') return [{ name: 'hotspot1', '.id': '*hs1', interface: 'bridge-hotbando', 'address-pool': 'hotbando-pool', profile: 'default', disabled: 'false' }];
            if (command === '/ip/hotspot/profile/print') return [{ name: 'default', '.id': '*1', default: 'true' }];
            if (command === '/ip/hotspot/user/profile/print') return [];
            return [];
        });
        mikrotikService.getRouterConnection.mockResolvedValue(conn);

        const result = await routerManager.configureRouter('router-1', {
            serverIP: '10.7.0.1', radiusSecret: 'test-secret', hotspotInterface: 'wlan1', ssid: 'HotBando'
        });

        expect(result.success).toBe(true);
        expect(result.config).toMatchObject({ hotspotInterface: 'bridge-hotbando', wifiInterface: 'wifi1' });
        expect(conn.write).toHaveBeenCalledWith('/ip/hotspot/set', expect.arrayContaining(['=.id=*hs1', '=interface=bridge-hotbando']));
        expect(conn.write).toHaveBeenCalledWith('/interface/wifi/set', expect.arrayContaining(['=.id=wifi1', '=ssid=HotBando']));
    });

    test('existing managed resources are updated on retries instead of added again', async () => {
        const managed = {
            '/ip/address/print': [{ '.id': '*a1', address: '10.5.50.1/24', interface: 'wlan1' }],
            '/ip/pool/print': [{ '.id': '*p1', name: 'hotbando-pool' }],
            '/ip/dhcp-server/network/print': [{ '.id': '*n1', address: '10.5.50.0/24' }],
            '/ip/dhcp-server/print': [{ '.id': '*d1', name: 'hotbando-dhcp' }],
            '/ip/hotspot/print': [{ '.id': '*hs1', name: 'hotspot1', interface: 'wlan1', 'address-pool': 'hotbando-pool', profile: 'default', disabled: 'false' }],
            '/ip/firewall/nat/print': [
                { '.id': '*m1', chain: 'srcnat', action: 'masquerade', 'src-address': '10.5.50.0/24' },
                { '.id': '*du', comment: 'HotBando dns', chain: 'dstnat', protocol: 'udp' },
                { '.id': '*dt', comment: 'HotBando dns', chain: 'dstnat', protocol: 'tcp' }
            ],
            '/ip/firewall/filter/print': [
                { '.id': '*fu', comment: 'HotBando DNS', chain: 'input', protocol: 'udp' },
                { '.id': '*ft', comment: 'HotBando DNS', chain: 'input', protocol: 'tcp' }
            ],
            '/radius/print': [{ '.id': '*r1', service: 'hotspot', address: '10.7.0.1' }],
            '/ip/hotspot/user/profile/print': [
                { '.id': '*up1', name: 'hotbando-free' },
                { '.id': '*up2', name: 'hotbando-paid' },
                { '.id': '*up3', name: 'hotbando-vip' }
            ]
        };
        const conn = makeConnection(command => Promise.resolve(managed[command] || []));
        mikrotikService.getRouterConnection.mockResolvedValue(conn);

        const first = await routerManager.configureRouter('router-1', { serverIP: '10.7.0.1', radiusSecret: 'test-secret' });
        const second = await routerManager.configureRouter('router-1', { serverIP: '10.7.0.1', radiusSecret: 'test-secret' });

        expect(first.success).toBe(true);
        expect(second.success).toBe(true);
        for (const menu of [
            '/ip/address', '/ip/pool', '/ip/dhcp-server/network', '/ip/dhcp-server',
            '/ip/hotspot', '/ip/firewall/nat', '/ip/firewall/filter', '/radius'
        ]) {
            expect(conn.write.mock.calls.some(([command]) => command === `${menu}/set`)).toBe(true);
            expect(conn.write.mock.calls.some(([command]) => command === `${menu}/add`)).toBe(false);
        }
        expect(conn.write.mock.calls.filter(([command]) => command === '/ip/hotspot/user/profile/add')).toHaveLength(0);
    });

    test('does not take over an unrelated hotspot server with the default name', async () => {
        const conn = makeConnection(command => {
            if (command === '/ip/hotspot/print') return [{ '.id': '*hs-site', name: 'hotspot1', interface: 'bridge-site', profile: 'site-profile', disabled: 'false' }];
            if (command === '/ip/hotspot/profile/print') return [{ '.id': '*profile-site', name: 'site-profile' }];
            return [];
        });
        mikrotikService.getRouterConnection.mockResolvedValue(conn);

        const result = await routerManager.configureRouter('router-1', {
            serverIP: '10.7.0.1', radiusSecret: 'test-secret'
        });

        expect(result.success).toBe(false);
        expect(result.failed.some(item => item.label === 'Ensure hotspot server')).toBe(true);
        expect(conn.write).not.toHaveBeenCalledWith('/ip/hotspot/set', expect.anything());
        expect(conn.write).not.toHaveBeenCalledWith('/ip/hotspot/add', expect.anything());
    });

    test('verification requires the requested RADIUS, NAT and Wi-Fi checks', async () => {
        const conn = makeConnection(async command => {
            if (command === '/ip/hotspot/print') return [{ name: 'hotspot1', profile: 'default', disabled: 'false' }];
            if (command === '/ip/dhcp-server/print') return [{ name: 'hotbando-dhcp', disabled: 'false' }];
            if (command === '/radius/print') return [];
            if (command === '/ip/hotspot/profile/print') return [{ name: 'default', 'use-radius': 'true', 'radius-accounting': 'true', 'radius-interim-update': '30s' }];
            if (command === '/ip/firewall/nat/print') return [];
            if (command === '/ip/route/print') return [{
                'dst-address': '0.0.0.0/0', gateway: '192.168.1.1', disabled: 'false', active: 'false'
            }];
            if (command === '/interface/wireless/print') return [];
            if (command === '/interface/wifi/print') return [];
            return [];
        });
        mikrotikService.getRouterConnection.mockResolvedValue(conn);

        const result = await routerManager.verifyConfiguration('router-1', {
            serverIP: '10.7.0.1', hotspotCidr: '10.5.50.0/24',
            requireRadius: true, requireNat: true, requireWifi: true
        });

        expect(result.configured).toBe(false);
        expect(result.checks).toMatchObject({
            hotspotServer: 'ok', dhcp: 'ok', radius: 'not_configured',
            radiusProfile: 'ok', accounting: 'ok', nat: 'not_configured', wanRoute: 'not_configured', wifi: 'not_configured'
        });
        expect(db.execute).not.toHaveBeenCalled();
    });

    test('verification recognizes an accounting-capable RADIUS profile and masquerade rule', async () => {
        const conn = makeConnection(async command => {
            if (command === '/ip/hotspot/print') return [{ name: 'hotspot1', profile: 'hs-main', disabled: 'false' }];
            if (command === '/ip/dhcp-server/print') return [{ name: 'hotbando-dhcp', disabled: 'false' }];
            if (command === '/radius/print') return [{ address: '10.7.0.1', service: 'hotspot' }];
            if (command === '/ip/hotspot/profile/print') return [{
                name: 'hs-main', 'use-radius': 'true', 'radius-accounting': 'true', 'radius-interim-update': '30s'
            }];
            if (command === '/ip/firewall/nat/print') return [{
                chain: 'srcnat', action: 'masquerade', 'src-address': '10.5.50.0/24'
            }];
            if (command === '/ip/route/print') return [{ 'dst-address': '0.0.0.0/0', gateway: '192.168.1.1', disabled: 'false' }];
            return [];
        });
        mikrotikService.getRouterConnection.mockResolvedValue(conn);

        const result = await routerManager.verifyConfiguration('router-1', { serverIP: '10.7.0.1' });

        expect(result.configured).toBe(true);
        expect(result.checks).toMatchObject({
            hotspotServer: 'ok', dhcp: 'ok', radius: 'ok', radiusProfile: 'ok',
            accounting: 'ok', nat: 'ok', wanRoute: 'ok', wifi: 'not_configured'
        });
        expect(db.execute).toHaveBeenCalledWith(
            expect.stringContaining('setup_status = "configured"'), ['router-1']
        );
    });
});
