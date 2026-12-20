const express = require('express');
const request = require('supertest');

jest.mock('../config/database', () => ({ execute: jest.fn() }));
jest.mock('../utils/mikrotik', () => ({ resolveClientMAC: jest.fn() }));
jest.mock('../services/paymentFulfillment', () => ({ fulfillOrder: jest.fn() }));
jest.mock('../middleware/security', () => ({ authRateLimit: (_req, _res, next) => next() }));
jest.mock('../controllers/hotspotController', () => ({
    helpers: { getRealClientMAC: req => req.query.mac || null, getRealSSID: () => null, formatRemainingTime: () => '' },
    loginUser: (_req, _res) => {}, register: (_req, _res) => {}, connect: (_req, _res) => {},
    disconnect: (_req, _res) => {}, voucher: (_req, _res) => {}, getAd: (_req, _res) => {},
    getAdsList: (_req, _res) => {}, completeAd: (_req, _res) => {}, getDeviceStatus: (_req, _res) => {}
}));

const db = require('../config/database');
const mikrotikService = require('../utils/mikrotik');
const { fulfillOrder } = require('../services/paymentFulfillment');
const hotspotApi = require('../routes/hotspotApi');

function makeApp(session) {
    const app = express();
    app.set('trust proxy', 1);
    app.use((req, _res, next) => { req.session = { ...session }; next(); });
    app.use('/api/hotspot', hotspotApi);
    return app;
}

const priorRouterASession = {
    mac: 'AA:AA:AA:AA:AA:AA', routerID: 'router-a', onWifi: true,
    portalIdentityVerified: true, portalClientIP: '10.0.0.10',
    hotbando_user: { id: 5, last_router_id: 'router-a', mac_address: 'AA:AA:AA:AA:AA:AA' }
};

describe('current portal identity flow', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        db.execute.mockImplementation(async (_sql, params) => [[{
            router_id: params?.[0], router_name: params?.[0], status: 'online', is_active: 1,
            ssid: 'HotBando', latitude: null, longitude: null, location: 'Dar'
        }]]);
    });

    test('second device on Router B replaces Router A history with Router B observed MAC', async () => {
        mikrotikService.resolveClientMAC.mockResolvedValue('BB:BB:BB:BB:BB:BB');
        const response = await request(makeApp(priorRouterASession))
            .get('/api/hotspot/session?router_id=router-b')
            .set('x-forwarded-for', '10.0.0.20');
        expect(response.body).toMatchObject({
            routerID: 'router-b', mac: 'BB:BB:BB:BB:BB:BB', onWifi: true, identityStatus: 'verified'
        });
        expect(response.body.user).not.toHaveProperty('mac_address');
        expect(response.body.user).not.toHaveProperty('last_router_id');
        expect(mikrotikService.resolveClientMAC).toHaveBeenCalledWith('router-b', '10.0.0.20');
        expect(db.execute.mock.calls.map(call => call[1][0])).toEqual(['router-b']);
    });

    test('Router B verification failure never falls back to active historical Router A', async () => {
        mikrotikService.resolveClientMAC.mockRejectedValue(new Error('router B unavailable'));
        const response = await request(makeApp(priorRouterASession))
            .get('/api/hotspot/session?router_id=router-b')
            .set('x-forwarded-for', '10.0.0.20');
        expect(response.body).toMatchObject({ routerID: 'router-b', mac: '', onWifi: false, identityStatus: 'unavailable' });
        expect(db.execute.mock.calls.map(call => call[1][0])).toEqual(['router-b']);
    });

    test('missing portal identity from outside the old client IP clears historical router and MAC', async () => {
        const response = await request(makeApp(priorRouterASession))
            .get('/api/hotspot/session')
            .set('x-forwarded-for', '198.51.100.40');
        expect(response.body).toMatchObject({ routerID: '', mac: '', onWifi: false, identityStatus: 'unverified' });
        expect(db.execute).not.toHaveBeenCalled();
        expect(mikrotikService.resolveClientMAC).not.toHaveBeenCalled();
    });

    test('requireWifi does not restore an online historical router for a different current client IP', async () => {
        const response = await request(makeApp(priorRouterASession))
            .get('/api/hotspot/dashboard')
            .set('x-forwarded-for', '10.0.0.20');
        expect(response.status).toBe(403);
        expect(response.body).toMatchObject({ onWifi: false, debug: { hasCurrentRouter: false, hasCurrentDevice: false } });
        expect(db.execute).not.toHaveBeenCalled();
    });

    test('reported MAC must agree with the MAC observed on the current router IP', async () => {
        const app = express();
        app.set('trust proxy', 1);
        app.use((req, _res, next) => { req.session = {}; next(); });
        app.use('/api/hotspot', hotspotApi);
        mikrotikService.resolveClientMAC.mockResolvedValue('BB:BB:BB:BB:BB:BB');
        const response = await request(app)
            .get('/api/hotspot/session?router_id=router-b&mac=CC:CC:CC:CC:CC:CC')
            .set('x-forwarded-for', '10.0.0.20');
        expect(response.body).toMatchObject({ routerID: 'router-b', mac: '', onWifi: false, identityStatus: 'unavailable' });
    });

    test('dashboard refresh and background polls never fulfill a payment or authorize the device', async () => {
        const sqlCalls = [];
        db.execute.mockImplementation(async (sql, params) => {
            sqlCalls.push(String(sql));
            if (/SELECT \* FROM users WHERE id = \?/i.test(sql)) {
                return [[{
                    id: 5,
                    name: 'No Package',
                    phone_number: '0711000005',
                    package: 'KARIBU HOT BANDO',
                    moneyspent: 0,
                    free_bytes: 0,
                    paid_bytes_remaining: 0,
                    paid_data_limit_bytes: 0,
                    usage_until: null,
                    last_router_id: 'router-b',
                    mac_address: 'BB:BB:BB:BB:BB:BB'
                }]];
            }
            if (/clickpesa_transactions/i.test(sql)) {
                return [[{ order_reference: 'HB-REF-PENDING', amount: 5000, processed: 0 }]];
            }
            if (/FROM ad_views/i.test(sql)) return [[{ count: 0 }]];
            if (/FROM system_settings/i.test(sql)) return [[{ setting_value: '8' }]];
            return [[]];
        });

        const session = {
            portalIdentityVerified: true,
            portalClientIP: '10.0.0.20',
            onWifi: true,
            routerID: 'router-b',
            mac: 'BB:BB:BB:BB:BB:BB',
            hotbando_user: { id: 5, name: 'No Package' }
        };

        // Simulate an initial load, a refresh and a background poll.
        for (let i = 0; i < 3; i += 1) {
            const response = await request(makeApp(session))
                .get('/api/hotspot/dashboard')
                .set('x-forwarded-for', '10.0.0.20');
            expect(response.status).toBe(200);
            expect(response.body).toMatchObject({ isActive: false, freeMB: '0.00', paidMB: '0.00' });
        }

        expect(fulfillOrder).not.toHaveBeenCalled();
        expect(sqlCalls.some(sql => /clickpesa_transactions/i.test(sql))).toBe(false);
        expect(mikrotikService.resolveClientMAC).not.toHaveBeenCalled();
    });
});
