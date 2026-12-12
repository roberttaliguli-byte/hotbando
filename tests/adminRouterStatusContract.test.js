'use strict';

jest.mock('../config/database', () => ({
    execute: jest.fn()
}));

jest.mock('../utils/wireguard', () => ({
    getWireGuardPeers: jest.fn()
}));

const db = require('../config/database');
const wireguardService = require('../utils/wireguard');
const mikrotikService = require('../utils/mikrotik');
const adminController = require('../controllers/adminController');

function mockRes() {
    const res = {};
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    return res;
}

describe('MikroTik telemetry, HotSpot to-address NAT lookup, and Admin dashboard contract', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'error').mockImplementation(() => {});
        jest.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test('resolveClientMAC matches RouterOS /ip/hotspot/host ?to-address= when HotSpot NAT translates client IP', async () => {
        const write = jest.fn(async (path, params) => {
            if (path === '/ip/hotspot/host/print' && params?.[0] === '?to-address=10.5.50.101') {
                return [{ '.id': '*1', address: '10.5.50.100', 'to-address': '10.5.50.101', 'mac-address': 'aa-14-36-52-c5-94' }];
            }
            return [];
        });
        jest.spyOn(mikrotikService, 'getRouterConnection').mockResolvedValue({ write });

        const mac = await mikrotikService.resolveClientMAC('HB-RB2011', '10.5.50.101');
        expect(mac).toBe('AA:14:36:52:C5:94');
        expect(write).toHaveBeenCalledWith('/ip/hotspot/host/print', ['?to-address=10.5.50.101']);
    });

    test('getFullRouterStatus sets managementReachable=true and counts enabled interfaces accurately', async () => {
        const write = jest.fn(async (path) => {
            if (path === '/system/identity/print') return [{ name: 'MikroTik' }];
            if (path === '/system/resource/print') {
                return [{
                    uptime: '1d2h',
                    version: '7.19 (stable)',
                    'cpu-load': '4',
                    'total-memory': '134217728',
                    'free-memory': '67108864',
                    platform: 'MikroTik',
                    'board-name': 'RB2011UiAS-2HnD'
                }];
            }
            if (path === '/ip/hotspot/active/print') return [{ '.id': '*1', address: '10.5.50.101' }];
            if (path === '/interface/print') {
                return [
                    { name: 'ether1', disabled: 'false' },
                    { name: 'wlan1', disabled: 'false' },
                    { name: 'ether2', disabled: 'true' }
                ];
            }
            return [];
        });
        jest.spyOn(mikrotikService, 'getRouterConnection').mockResolvedValue({ write });

        const result = await mikrotikService.getFullRouterStatus('HB-RB2011');
        expect(result.success).toBe(true);
        expect(result.status).toMatchObject({
            routerID: 'HB-RB2011',
            identity: 'MikroTik',
            isOnline: true,
            managementReachable: true,
            version: '7.19 (stable)',
            boardName: 'RB2011UiAS-2HnD',
            cpu: 4,
            memory: 50,
            activeUsers: 1,
            interfaces: 2,
            totalInterfaces: 3
        });
    });

    test('getFullRouterStatus classifies timeout failure with managementReachable=false', async () => {
        jest.spyOn(mikrotikService, 'getRouterConnection').mockRejectedValue(
            new mikrotikService.RouterOSOperationError('HB-MIKROTIK-OPERATION-TIMEOUT', 'status', 15000)
        );

        const result = await mikrotikService.getFullRouterStatus('HB-RB2011');
        expect(result.success).toBe(false);
        expect(result.category).toBe('timeout');
        expect(result.code).toBe('ROUTER_API_TIMEOUT');
        expect(result.status).toMatchObject({
            routerID: 'HB-RB2011',
            isOnline: false,
            managementReachable: false,
            errorCategory: 'timeout',
            code: 'ROUTER_API_TIMEOUT'
        });
    });

    test('getAllRoutersStatus returns Routers.vue lifecycle and WireGuard telemetry fields', async () => {
        const recent = new Date(Date.now() - 30 * 1000).toISOString();
        const epoch = Math.floor(Date.now() / 1000) - 20;
        const handshakeIso = new Date(epoch * 1000).toISOString();

        db.execute.mockResolvedValueOnce([[{
            router_id: 'HB-RB2011',
            router_name: 'MikroTik',
            status: 'online',
            setup_status: 'configured',
            setup_completed_at: recent,
            wireguard_configured: 1,
            last_seen: recent,
            last_heartbeat_at: recent,
            last_poll_at: recent,
            total_users: 4,
            active_users: 1
        }]]);

        wireguardService.getWireGuardPeers.mockResolvedValueOnce({
            success: true,
            managementAvailable: true,
            hostStatusVerified: true,
            hasRegisteredPeers: true,
            fleetState: 'online',
            peers: [{
                routerId: 'HB-RB2011',
                status: 'online',
                peerState: 'connected',
                handshakeEpochSeconds: epoch,
                lastHandshakeAt: handshakeIso
            }]
        });

        const res = mockRes();
        await adminController.getAllRoutersStatus({}, res);

        expect(res.status).not.toHaveBeenCalledWith(500);
        const body = res.json.mock.calls[0][0];
        expect(body.success).toBe(true);
        expect(body.routers).toHaveLength(1);
        expect(body.routers[0]).toMatchObject({
            routerId: 'HB-RB2011',
            routerName: 'MikroTik',
            isOnline: true,
            internetStatus: 'online',
            wireGuardStatus: 'online',
            operationalState: 'online',
            totalUsers: 4,
            lastHandshakeAt: handshakeIso,
            lastHeartbeatAt: recent,
            lastPollAt: recent,
            lastConfigurationVerifiedAt: recent
        });
    });

    test('getRouterLiveStatus returns 200 on verified telemetry and 503 when router management is unavailable', async () => {
        const spy = jest.spyOn(mikrotikService, 'getFullRouterStatus')
            .mockResolvedValueOnce({
                success: true,
                status: { routerID: 'HB-RB2011', isOnline: true, managementReachable: true, cpu: 2, memory: 48 }
            })
            .mockResolvedValueOnce({
                success: false,
                category: 'timeout',
                code: 'ROUTER_API_TIMEOUT',
                message: 'RouterOS management API timed out.',
                status: { routerID: 'HB-RB2011', isOnline: false, managementReachable: false, errorCategory: 'timeout', code: 'ROUTER_API_TIMEOUT' }
            });

        const okRes = mockRes();
        await adminController.getRouterLiveStatus({ params: { routerID: 'HB-RB2011' } }, okRes);
        expect(okRes.status).not.toHaveBeenCalled();
        expect(okRes.json).toHaveBeenCalledWith({
            success: true,
            status: expect.objectContaining({ managementReachable: true, cpu: 2, memory: 48 })
        });

        const errRes = mockRes();
        await adminController.getRouterLiveStatus({ params: { routerID: 'HB-RB2011' } }, errRes);
        expect(errRes.status).toHaveBeenCalledWith(503);
        expect(errRes.json).toHaveBeenCalledWith(expect.objectContaining({
            success: false,
            category: 'timeout',
            code: 'ROUTER_API_TIMEOUT'
        }));
        spy.mockRestore();
    });
});
