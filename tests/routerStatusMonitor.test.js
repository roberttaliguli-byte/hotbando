jest.mock('../config/database', () => ({ execute: jest.fn() }));
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../utils/wireguard', () => ({ getWireGuardPeers: jest.fn() }));

const db = require('../config/database');
const wireguard = require('../utils/wireguard');
const { checkStaleRouters } = require('../utils/routerStatusMonitor');

describe('router status monitor', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        db.execute.mockResolvedValue([{ affectedRows: 1 }, []]);
    });

    test('persists per-router handshake status so stale online routers transition offline', async () => {
        db.execute.mockResolvedValueOnce([[
            { router_id: 'HB-ONLINE', status: 'offline' },
            { router_id: 'HB-STALE', status: 'online' },
            { router_id: 'HB-MISSING', status: 'online' }
        ], []]);
        wireguard.getWireGuardPeers.mockResolvedValue({ success: true, peers: [
            { routerId: 'HB-ONLINE', status: 'online' },
            { routerId: 'HB-STALE', status: 'offline' }
        ] });

        const result = await checkStaleRouters();

        expect(result).toEqual({ updated: 3, skipped: false });
        expect(db.execute).toHaveBeenCalledTimes(4);
        expect(db.execute.mock.calls.slice(1).map(([, params]) => params)).toEqual([
            ['online', 'HB-ONLINE'], ['offline', 'HB-STALE'], ['offline', 'HB-MISSING']
        ]);
        expect(db.execute.mock.calls.slice(1).every(([sql]) => /setup_status = 'configured'/.test(sql))).toBe(true);
    });

    test('does not change database status when host peer status cannot be verified', async () => {
        wireguard.getWireGuardPeers.mockResolvedValue({ success: false, peers: [] });
        await expect(checkStaleRouters()).resolves.toEqual({ updated: 0, skipped: true });
        expect(db.execute).not.toHaveBeenCalled();
    });
});
