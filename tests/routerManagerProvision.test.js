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
            if (command === '/ip/hotspot/print') return Promise.resolve([{ name: 'hotspot1', profile: 'default', disabled: 'false' }]);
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
            if (command === '/ip/hotspot/print') return Promise.resolve([{ name: 'hotspot1', profile: 'default', disabled: 'false' }]);
            if (command === '/ip/hotspot/profile/print') return Promise.resolve([{ name: 'default', '.id': '*1', default: 'true' }]);
            if (command === '/ip/hotspot/user/profile/print') return Promise.resolve([]);
            return Promise.resolve([]);
        });
        mikrotikService.getRouterConnection.mockResolvedValue(conn);

        const result = await routerManager.configureRouter('router-1', {
            serverIP: '10.7.0.1', radiusSecret: 'test-secret'
        });

        expect(result.success).toBe(false);
        expect(result.failed.some(item => item.label === 'Add NAT masquerade')).toBe(true);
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
            if (command === '/ip/hotspot/print') return [{ name: 'hotspot1', profile: 'default', disabled: 'false' }];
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
        expect(conn.write).toHaveBeenCalledWith('/ip/hotspot/add', expect.arrayContaining(['=interface=bridge-hotbando']));
        expect(conn.write).toHaveBeenCalledWith('/interface/wifi/set', expect.arrayContaining(['=.id=wifi1', '=ssid=HotBando']));
    });

    test('verification requires the requested RADIUS, NAT and Wi-Fi checks', async () => {
        const conn = makeConnection(async command => {
            if (command === '/ip/hotspot/print') return [{ name: 'hotspot1', profile: 'default', disabled: 'false' }];
            if (command === '/ip/dhcp-server/print') return [{ name: 'hotbando-dhcp', disabled: 'false' }];
            if (command === '/radius/print') return [];
            if (command === '/ip/hotspot/profile/print') return [{ name: 'default', 'use-radius': 'true', 'radius-accounting': 'true', 'radius-interim-update': '30s' }];
            if (command === '/ip/firewall/nat/print') return [];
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
            radiusProfile: 'ok', accounting: 'ok', nat: 'not_configured', wifi: 'not_configured'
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
            return [];
        });
        mikrotikService.getRouterConnection.mockResolvedValue(conn);

        const result = await routerManager.verifyConfiguration('router-1', { serverIP: '10.7.0.1' });

        expect(result.configured).toBe(true);
        expect(result.checks).toMatchObject({
            hotspotServer: 'ok', dhcp: 'ok', radius: 'ok', radiusProfile: 'ok',
            accounting: 'ok', nat: 'ok', wifi: 'not_configured'
        });
        expect(db.execute).toHaveBeenCalledWith(
            expect.stringContaining('setup_status = "configured"'), ['router-1']
        );
    });
});
