jest.mock('../utils/mikrotik', () => ({
    getRouterConnection: jest.fn()
}));

const mikrotikService = require('../utils/mikrotik');
const hotspotController = require('../controllers/hotspotController');

function response() {
    return {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; }
    };
}

describe('hotspot device active-session status', () => {
    beforeEach(() => jest.clearAllMocks());

    test('reports an active session when RouterOS MAC matches case-insensitively', async () => {
        mikrotikService.getRouterConnection.mockResolvedValue({
            write: jest.fn().mockResolvedValue([
                { 'mac-address': 'aa:bb:cc:dd:ee:ff' }
            ])
        });
        const res = response();

        await hotspotController.getDeviceStatus({
            session: {
                mac: 'AA:BB:CC:DD:EE:FF',
                routerID: 'router-1',
                hotbando_user: { id: 7, name: 'Customer' }
            }
        }, res);

        expect(res.statusCode).toBe(200);
        expect(res.body).toMatchObject({ success: true, connectionStatus: 'active_session', isConnectedToRouter: true });
    });

    test('reports disconnected only after RouterOS successfully returns no matching session', async () => {
        mikrotikService.getRouterConnection.mockResolvedValue({
            write: jest.fn().mockResolvedValue([{ 'mac-address': '11:22:33:44:55:66' }])
        });
        const res = response();

        await hotspotController.getDeviceStatus({
            session: {
                mac: 'AA:BB:CC:DD:EE:FF',
                routerID: 'router-1',
                hotbando_user: { id: 7 }
            }
        }, res);

        expect(res.body).toMatchObject({ success: true, connectionStatus: 'disconnected', isConnectedToRouter: false });
    });

    test('reports unknown when RouterOS cannot be queried', async () => {
        mikrotikService.getRouterConnection.mockRejectedValue(new Error('router timeout'));
        const res = response();

        await hotspotController.getDeviceStatus({
            session: {
                mac: 'AA:BB:CC:DD:EE:FF',
                routerID: 'router-1',
                hotbando_user: { id: 7 }
            }
        }, res);

        expect(res.statusCode).toBe(503);
        expect(res.body).toMatchObject({ success: false, connectionStatus: 'unknown' });
    });
});
