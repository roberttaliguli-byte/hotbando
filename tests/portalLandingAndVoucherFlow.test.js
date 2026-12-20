'use strict';

const express = require('express');
const request = require('supertest');
const fs = require('fs');
const path = require('path');

jest.mock('../config/database', () => ({
    execute: jest.fn(),
    getConnection: jest.fn()
}));
jest.mock('../utils/clickpesa', () => ({
    previewUSSDPush: jest.fn(),
    initiateUSSDPush: jest.fn(),
    queryPaymentStatus: jest.fn()
}));
jest.mock('../middleware/security', () => ({
    authRateLimit: (_req, _res, next) => next()
}));

const db = require('../config/database');
const bcrypt = require('bcryptjs');
const clickpesa = require('../utils/clickpesa');
const mikrotikService = require('../utils/mikrotik');
const hotspotController = require('../controllers/hotspotController');
const clickpesaController = require('../controllers/clickpesaController');
const hotspotApi = require('../routes/hotspotApi');

function makePortalApp(sessionObj = {}) {
    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json());
    app.use((req, _res, next) => {
        req.session = sessionObj;
        if (!req.session.regenerate) req.session.regenerate = (cb) => cb(null);
        if (!req.session.destroy) req.session.destroy = (cb) => cb(null);
        next();
    });
    app.use('/api/hotspot', hotspotApi);
    app.post('/api/clickpesa/preview', clickpesaController.previewPayment);
    app.post('/api/clickpesa/pay', clickpesaController.initiatePayment);
    return app;
}

describe('Captive Portal Quick Voutcher, Quick Package Checkout & UI Integrity', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'log').mockImplementation(() => {});
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        jest.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test('POST /api/hotspot/voucher/quick rejects unverified non-WiFi requests with 403', async () => {
        const app = makePortalApp({ onWifi: false, portalIdentityVerified: false });
        const res = await request(app)
            .post('/api/hotspot/voucher/quick')
            .set('x-forwarded-for', '41.59.10.20')
            .send({ phone_number: '0712345678', voucher_code: 'HB-TEST-1111-2222' });

        expect(res.status).toBe(403);
        expect(res.body.onWifi).toBe(false);
    });

    test('POST /api/hotspot/voucher/quick rejects invalid voucher before creating any customer row', async () => {
        db.execute.mockImplementation(async (sql) => {
            if (/FROM vouchers v JOIN packages/i.test(sql)) return [[]];
            return [[]];
        });

        const app = makePortalApp({
            portalIdentityVerified: true,
            portalClientIP: '41.59.10.20',
            onWifi: true,
            routerID: 'HB-RB2011',
            mac: '4E:7E:8C:EA:3C:FB'
        });

        const res = await request(app)
            .post('/api/hotspot/voucher/quick')
            .set('x-forwarded-for', '41.59.10.20')
            .send({ phone_number: '0712345678', voucher_code: 'BAD-CODE' });

        expect(res.status).toBe(400);
        const insertedUser = db.execute.mock.calls.some(([sql]) => /INSERT INTO users/i.test(sql));
        expect(insertedUser).toBe(false);
    });

    test('POST /api/hotspot/voucher/quick creates QUICK guest, redeems atomically, binds MAC before RouterOS, and leaves web session unauthenticated', async () => {
        const callOrder = [];
        db.execute.mockImplementation(async (sql) => {
            if (/FROM vouchers v JOIN packages/i.test(sql)) {
                return [[{
                    id: 91, voucher_code: 'HB-1111-2222-3333', package_id: 2, package_name: 'MASAA 24',
                    duration_hours: 24, data_limit_mb: 0, price: 1000, is_used: 0
                }]];
            }
            if (/SELECT router_id FROM mikrotiks/i.test(sql)) return [[{ router_id: 'HB-RB2011' }]];
            if (/SELECT \* FROM users WHERE phone_number IN/i.test(sql)) return [[]];
            if (/INSERT INTO users/i.test(sql)) return [{ insertId: 505 }];
            if (/SELECT \* FROM users WHERE id = \?/i.test(sql)) {
                return [[{
                    id: 505, name: 'Mteja 5678', phone_number: '0712345678', role: 'customer',
                    package: 'MASAA 24', verification_code: 'QUICK', is_active: 1
                }]];
            }
            if (/UPDATE vouchers SET is_used = 1/i.test(sql)) return [{ affectedRows: 1 }];
            if (/SELECT usage_start, usage_until/i.test(sql)) {
                return [[{ usage_start: null, usage_until: null, paid_bytes_remaining: 0, paid_data_limit_bytes: 0 }]];
            }
            if (/UPDATE users SET mac_address = \?, last_router_id = \?/i.test(sql)) {
                callOrder.push('bind');
                return [{ affectedRows: 1 }];
            }
            return [[]];
        });

        const addSpy = jest.spyOn(mikrotikService, 'addUserToRouter').mockImplementationOnce(async () => {
            callOrder.push('addUserToRouter');
            return true;
        });

        const session = {
            portalIdentityVerified: true,
            portalClientIP: '41.59.10.20',
            hotspotClientIP: '10.5.50.104',
            onWifi: true,
            routerID: 'HB-RB2011',
            mac: '4E:7E:8C:EA:3C:FB'
        };

        const res = await request(makePortalApp(session))
            .post('/api/hotspot/voucher/quick')
            .set('x-forwarded-for', '41.59.10.20')
            .send({ phone_number: '+255712345678', voucher_code: ' hb-1111-2222-3333 ' });

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            success: 'success',
            routerConnected: true,
            package: 'MASAA 24',
            phone: '0712345678'
        });
        expect(callOrder).toEqual(['bind', 'addUserToRouter']);
        expect(addSpy).toHaveBeenCalledWith('4E:7E:8C:EA:3C:FB', 'HB-RB2011', expect.any(Number), 0);
        expect(session.hotbando_user).toBeUndefined();
    });

    test('POST /api/hotspot/voucher/quick reports routerConnected false honestly when router refuses connection', async () => {
        db.execute.mockImplementation(async (sql) => {
            if (/FROM vouchers v JOIN packages/i.test(sql)) {
                return [[{
                    id: 92, voucher_code: 'HB-AAAA-BBBB-CCCC', package_id: 2, package_name: 'MASAA 24',
                    duration_hours: 24, data_limit_mb: 0, price: 1000, is_used: 0
                }]];
            }
            if (/SELECT router_id FROM mikrotiks/i.test(sql)) return [[{ router_id: 'HB-RB2011' }]];
            if (/SELECT \* FROM users WHERE phone_number IN/i.test(sql)) {
                return [[{ id: 77, name: 'Existing Customer', phone_number: '0712345678', role: 'customer', is_active: 1 }]];
            }
            if (/UPDATE vouchers SET is_used = 1/i.test(sql)) return [{ affectedRows: 1 }];
            if (/SELECT usage_start, usage_until/i.test(sql)) {
                return [[{ usage_start: null, usage_until: null, paid_bytes_remaining: 0, paid_data_limit_bytes: 0 }]];
            }
            if (/SELECT \* FROM users WHERE id = \?/i.test(sql)) {
                return [[{ id: 77, name: 'Existing Customer', phone_number: '0712345678', role: 'customer', is_active: 1 }]];
            }
            return [[]];
        });
        jest.spyOn(mikrotikService, 'addUserToRouter').mockResolvedValueOnce(false);

        const res = await request(makePortalApp({
            portalIdentityVerified: true,
            portalClientIP: '41.59.10.20',
            onWifi: true,
            routerID: 'HB-RB2011',
            mac: '4E:7E:8C:EA:3C:FB'
        }))
            .post('/api/hotspot/voucher/quick')
            .set('x-forwarded-for', '41.59.10.20')
            .send({ phone_number: '0712345678', voucher_code: 'HB-AAAA-BBBB-CCCC' });

        expect(res.status).toBe(200);
        expect(res.body.routerConnected).toBe(false);
        expect(res.body.message).toContain('router haijathibitisha');
    });

    test('hotspotController.register upgrades a QUICK portal customer row while preserving redeemed entitlement', async () => {
        jest.spyOn(bcrypt, 'hash').mockResolvedValue('real-bcrypt-pw');
        db.execute.mockImplementation(async (sql) => {
            if (/SELECT id, is_active, verification_code FROM users WHERE phone_number = \?/i.test(sql)) {
                return [[{ id: 505, is_active: 1, verification_code: 'QUICK' }]];
            }
            if (/FROM mikrotiks WHERE router_id = \?/i.test(sql)) return [[{ router_id: 'HB-RB2011' }]];
            if (/SELECT \* FROM users WHERE id = \?/i.test(sql)) {
                return [[{
                    id: 505, name: 'Neema Juma', phone_number: '0712345678', role: 'customer',
                    package: 'MASAA 24', usage_until: new Date(Date.now() + 86400000),
                    free_bytes: 0, verification_code: null, is_active: 1
                }]];
            }
            return [[]];
        });

        const session = {
            portalIdentityVerified: true,
            portalClientIP: '41.59.10.20',
            hotspotClientIP: '10.5.50.104',
            routerID: 'HB-RB2011',
            mac: '4E:7E:8C:EA:3C:FB',
            regenerate: (cb) => cb(null)
        };
        const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };

        await hotspotController.register({
            ip: '41.59.10.20', query: {}, headers: {},
            body: {
                name: 'Neema Juma',
                phone_number: '0712345678',
                password: 'password123',
                password_confirm: 'password123'
            },
            session
        }, res);

        expect(res.body.success).toBe(true);
        const upgradeSql = db.execute.mock.calls.find(([sql]) => /verification_code = NULL/i.test(sql));
        expect(upgradeSql).toBeDefined();
        expect(session.hotbando_user.package).toBe('MASAA 24');
    });

    test('ClickPesa preview and pay allow verified portal guests while blocking unverified non-logged-in requests', async () => {
        const unverified = await request(makePortalApp({}))
            .post('/api/clickpesa/preview')
            .set('x-forwarded-for', '41.59.10.20')
            .send({ purpose: 'package_purchase', package_id: 2, phoneNumber: '0712345678' });
        expect(unverified.status).toBe(401);

        clickpesa.previewUSSDPush.mockResolvedValue({
            sender: { accountProvider: 'M-Pesa' },
            activeMethods: [{ name: 'M-Pesa', status: 'AVAILABLE', fee: 100 }]
        });
        clickpesa.initiateUSSDPush.mockResolvedValue({
            id: 'cp_tx_1',
            status: 'PROCESSING',
            channel: 'M-Pesa'
        });
        db.execute.mockImplementation(async (sql) => {
            if (/SELECT id, price FROM packages/i.test(sql)) return [[{ id: 2, price: 1000 }]];
            if (/SELECT id, price, duration_hours, name FROM packages/i.test(sql)) {
                return [[{ id: 2, price: 1000, duration_hours: 24, name: 'MASAA 24' }]];
            }
            if (/SELECT \* FROM users WHERE phone_number IN/i.test(sql)) return [[]];
            if (/INSERT INTO users/i.test(sql)) return [{ insertId: 777 }];
            if (/SELECT \* FROM users WHERE id = \?/i.test(sql)) {
                return [[{ id: 777, name: 'Mteja 5678', phone_number: '0712345678', role: 'customer', is_active: 1 }]];
            }
            if (/SELECT name, duration_hours FROM packages/i.test(sql)) {
                return [[{ name: 'MASAA 24', duration_hours: 24 }]];
            }
            return [[]];
        });

        const portalSession = {
            portalIdentityVerified: true,
            portalClientIP: '41.59.10.20',
            hotspotClientIP: '10.5.50.104',
            onWifi: true,
            routerID: 'HB-RB2011',
            mac: '4E:7E:8C:EA:3C:FB'
        };

        const preview = await request(makePortalApp(portalSession))
            .post('/api/clickpesa/preview')
            .set('x-forwarded-for', '41.59.10.20')
            .send({ purpose: 'package_purchase', package_id: 2, phoneNumber: '0712345678' });
        expect(preview.status).toBe(200);
        expect(preview.body).toMatchObject({ success: true, amount: 1000, fee: 100, total: 1100 });

        const pay = await request(makePortalApp(portalSession))
            .post('/api/clickpesa/pay')
            .set('x-forwarded-for', '41.59.10.20')
            .send({ purpose: 'package_purchase', package_id: 2, phoneNumber: '0712345678', expectedTotal: 1100 });
        expect(pay.status).toBe(200);
        expect(pay.body.success).toBe(true);
        const txInsert = db.execute.mock.calls.find(([sql]) => /INSERT INTO clickpesa_transactions/i.test(sql));
        expect(txInsert[1][1]).toBe(777);
        const extra = JSON.parse(txInsert[1][6]);
        expect(extra).toMatchObject({
            portal_identity_verified: true,
            mac_address: '4E:7E:8C:EA:3C:FB',
            router_id: 'HB-RB2011'
        });
    });

    test('Captive Index.vue and Dashboard.vue match real design requirements and strip all mock artifacts', () => {
        const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'views', 'hotspot', 'Index.vue'), 'utf8');
        const dashSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'views', 'hotspot', 'Dashboard.vue'), 'utf8');

        expect(indexSrc).toContain('Voutcher');
        expect(indexSrc).toContain('tafadhari subili tukiwa tunakuunganisha');
        expect(indexSrc).toContain('hb-btn-shake');
        expect(indexSrc).not.toContain('showAdsPromptModal');
        expect(indexSrc).not.toContain('MandatoryInstallGate');
        expect(indexSrc).not.toContain('0776126464');
        expect(indexSrc).not.toContain('Demo login');
        expect(indexSrc).not.toContain('cdn.tailwindcss.com');

        const dashTemplate = dashSrc.split('<script')[0];
        expect(dashSrc).not.toContain('ensureRouterAccess');
        expect(dashSrc).not.toContain('Simulate Call');
        expect(dashSrc).not.toContain('Juma Bakari');
        expect(dashSrc).not.toContain('84.2 Mbps');
        expect(dashSrc).not.toContain('cdn.tailwindcss.com');
        expect(dashTemplate).not.toContain('store.routerID');
        expect(dashTemplate).not.toContain('store.mac');
        expect(dashTemplate).not.toContain('Router:');
        expect(dashSrc).toContain('Salio limesasishwa na matumizi ya router');
        expect(dashSrc).toContain('see available ads');
        expect(dashSrc).toContain('TUMIA VOCHA');
        expect(dashSrc).toContain('hb-btn-shake');
    });
});
