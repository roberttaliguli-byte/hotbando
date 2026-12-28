'use strict';

const express = require('express');
const request = require('supertest');
const fs = require('fs');
const path = require('path');

jest.mock('../config/database', () => ({
    execute: jest.fn(),
    getConnection: jest.fn()
}));

const db = require('../config/database');
const bcrypt = require('bcryptjs');
const hotspotController = require('../controllers/hotspotController');
const mikrotikService = require('../utils/mikrotik');
const hotspotApi = require('../routes/hotspotApi');
const routerProvision = require('../utils/routerProvision');

function makeRes() {
    const res = { statusCode: 200 };
    res.status = jest.fn((c) => { res.statusCode = c; return res; });
    res.json = jest.fn((b) => { res.body = b; return res; });
    return res;
}

describe('Captive portal enforcement, zero free signup, and RouterOS RADIUS gating', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'log').mockImplementation(() => {});
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        jest.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test('register initializes customer with 0 free_bytes, NULL usage_until, and never auto-connects to RouterOS', async () => {
        jest.spyOn(bcrypt, 'hash').mockResolvedValue('hashed-pw');
        const addSpy = jest.spyOn(mikrotikService, 'addUserToRouter');

        db.execute.mockImplementation(async (sql) => {
            if (/FROM users WHERE phone_number = \?/i.test(sql)) return [[]];
            if (/FROM mikrotiks WHERE router_id = \?/i.test(sql)) return [[{ router_id: 'HB-RB2011', router_name: 'RB2011' }]];
            if (/INSERT INTO users/i.test(sql)) return [{ insertId: 42 }];
            if (/SELECT \* FROM users WHERE id = \?/i.test(sql)) {
                return [[{
                    id: 42,
                    name: 'Test Customer',
                    phone_number: '0712345678',
                    role: 'customer',
                    package: 'KARIBU HOT BANDO',
                    free_bytes: 0,
                    paid_bytes_remaining: 0,
                    paid_data_limit_bytes: 0,
                    usage_start: null,
                    usage_until: null,
                    is_active: 1
                }]];
            }
            return [[]];
        });

        const session = {
            portalIdentityVerified: true,
            portalClientIP: '41.59.10.20',
            hotspotClientIP: '10.5.50.101',
            routerID: 'HB-RB2011',
            mac: 'AA:14:36:52:C5:94',
            regenerate: (cb) => cb(null)
        };
        const res = makeRes();

        await hotspotController.register({
            ip: '41.59.10.20',
            query: {},
            headers: {},
            body: {
                name: 'Test Customer',
                phone_number: '0712345678',
                password: 'password123',
                password_confirm: 'password123'
            },
            session
        }, res);

        expect(res.body).toMatchObject({
            success: true,
            routerConnected: false,
            freeBytes: 0,
            mac: 'AA:14:36:52:C5:94',
            routerID: 'HB-RB2011'
        });
        expect(addSpy).not.toHaveBeenCalled();
    });

    test('loginUser binds MAC exclusively and lands user on dashboard without calling addUserToRouter', async () => {
        jest.spyOn(bcrypt, 'compare').mockResolvedValue(true);
        const addSpy = jest.spyOn(mikrotikService, 'addUserToRouter');

        db.execute.mockImplementation(async (sql) => {
            if (/SELECT \* FROM users WHERE phone_number = \?/i.test(sql)) {
                return [[{
                    id: 7,
                    name: 'Paid User',
                    phone_number: '0712345679',
                    password: 'hash',
                    role: 'customer',
                    free_bytes: 0,
                    usage_until: new Date(Date.now() + 3600 * 1000),
                    is_active: 1
                }]];
            }
            if (/FROM mikrotiks WHERE router_id = \?/i.test(sql)) return [[{ router_id: 'HB-RB2011', router_name: 'RB2011' }]];
            if (/FROM pending_package_grants/i.test(sql)) return [[]];
            return [[]];
        });

        const session = {
            portalIdentityVerified: true,
            portalClientIP: '41.59.10.20',
            hotspotClientIP: '10.5.50.101',
            routerID: 'HB-RB2011',
            mac: 'AA:14:36:52:C5:94',
            regenerate: (cb) => cb(null)
        };
        const res = makeRes();

        await hotspotController.loginUser({
            ip: '41.59.10.20',
            query: {},
            headers: {},
            body: { phone_number: '0712345679', password: 'password123' },
            session
        }, res);

        expect(res.body).toMatchObject({
            success: true,
            onWifi: true,
            identityStatus: 'verified',
            mac: 'AA:14:36:52:C5:94',
            routerID: 'HB-RB2011'
        });
        expect(addSpy).not.toHaveBeenCalled();
        const clearOtherSql = db.execute.mock.calls.find(([sql]) => /SET mac_address = NULL/i.test(sql));
        expect(clearOtherSql).toBeDefined();
    });

    test('addUserToRouter grants short portal_connect_until window, removes local hotspot users, and triggers RADIUS re-auth', async () => {
        db.execute.mockResolvedValue([[]]);
        const write = jest.fn(async (cmd) => {
            if (cmd === '/ip/hotspot/profile/print') {
                return [{ '.id': '*1', name: 'hotbando-profile', 'login-by': 'http-pap,http-chap,mac', 'mac-auth-mode': 'mac-as-username-and-password' }];
            }
            if (cmd === '/ip/hotspot/user/print') return [{ '.id': '*U9', name: 'AA:14:36:52:C5:94' }];
            if (cmd === '/ip/hotspot/active/print') return [];
            if (cmd === '/ip/hotspot/host/print') return [{ '.id': '*H1' }];
            return [];
        });
        jest.spyOn(mikrotikService, 'getRouterConnection').mockResolvedValue({ write });

        const ok = await mikrotikService.addUserToRouter('AA:14:36:52:C5:94', 'HB-RB2011', 3600, 0);
        expect(ok).toBe(true);

        const grantCall = db.execute.mock.calls.find(([sql]) => /SET portal_connect_until = DATE_ADD/i.test(sql));
        expect(grantCall).toBeDefined();
        expect(grantCall[1]).toEqual(['HB-RB2011', 'aa143652c594']);

        expect(write).toHaveBeenCalledWith('/ip/hotspot/user/remove', ['=.id=*U9']);
        expect(write).not.toHaveBeenCalledWith('/ip/hotspot/user/add', expect.anything());
        expect(write).toHaveBeenCalledWith('/ip/hotspot/host/remove', ['=.id=*H1']);
    });

    test('/api/hotspot/dashboard and /api/hotspot/usage report paidMB 0.00 instead of Unlimited when user has no active paid bundle', async () => {
        db.execute.mockImplementation(async (sql) => {
            if (/SELECT \* FROM users WHERE id = \?/i.test(sql)) {
                return [[{
                    id: 99,
                    name: 'Unpaid User',
                    phone_number: '0700000000',
                    package: 'KARIBU HOT BANDO',
                    moneyspent: 0,
                    free_bytes: 0,
                    paid_bytes_remaining: 0,
                    paid_data_limit_bytes: 0,
                    usage_start: null,
                    usage_until: null
                }]];
            }
            if (/SELECT free_bytes, paid_bytes_remaining/i.test(sql)) {
                return [[{
                    free_bytes: 0,
                    paid_bytes_remaining: 0,
                    paid_data_limit_bytes: 0,
                    usage_until: null,
                    moneyspent: 0,
                    package: 'KARIBU HOT BANDO'
                }]];
            }
            if (/FROM ad_views/i.test(sql)) return [[{ count: 0 }]];
            if (/FROM system_settings/i.test(sql)) return [[{ setting_value: '8' }]];
            return [[]];
        });

        const app = express();
        app.set('trust proxy', 1);
        app.use((req, _res, next) => {
            req.session = {
                portalIdentityVerified: true,
                portalClientIP: '41.59.10.20',
                onWifi: true,
                routerID: 'HB-RB2011',
                mac: 'AA:14:36:52:C5:94',
                hotbando_user: { id: 99, name: 'Unpaid User' }
            };
            next();
        });
        app.use('/api/hotspot', hotspotApi);

        const dash = await request(app).get('/api/hotspot/dashboard').set('x-forwarded-for', '41.59.10.20');
        expect(dash.status).toBe(200);
        expect(dash.body.isActive).toBe(false);
        expect(dash.body.freeMB).toBe('0.00');
        expect(dash.body.paidMB).toBe('0.00');
        expect(dash.body.routerStatus).toBeUndefined();
        expect(dash.body.routerMessage).toBeUndefined();
        expect(dash.body.connectedUsers).toBeUndefined();
        expect(dash.body.mac).toBe('AA:14:36:52:C5:94');
        expect(dash.body.balanceFreshness).toBe('unverified');

        const usage = await request(app).get('/api/hotspot/usage').set('x-forwarded-for', '41.59.10.20');
        expect(usage.status).toBe(200);
        expect(usage.body.isActive).toBe(false);
        expect(usage.body.freeMB).toBe('0.00');
        expect(usage.body.paidMB).toBe('0.00');
        expect(usage.body.balanceFreshness).toBe('unverified');
    });

    test('dashboard labels balance freshness from RADIUS accounting and never claims a live connection', async () => {
        let accountingAt = new Date().toISOString();
        db.execute.mockImplementation(async (sql) => {
            if (/SELECT \* FROM users WHERE id = \?/i.test(sql)) {
                return [[{
                    id: 99,
                    name: 'Balance User',
                    phone_number: '0700000000',
                    package: 'KARIBU HOT BANDO',
                    moneyspent: 0,
                    free_bytes: 5 * 1024 * 1024,
                    paid_bytes_remaining: 0,
                    paid_data_limit_bytes: 0,
                    usage_start: null,
                    usage_until: null
                }]];
            }
            if (/FROM radius_usage_sessions/i.test(sql)) return [[{ last_accounting_at: accountingAt }]];
            if (/FROM ad_views/i.test(sql)) return [[{ count: 0 }]];
            if (/FROM system_settings/i.test(sql)) return [[{ setting_value: '8' }]];
            return [[]];
        });

        const app = express();
        app.set('trust proxy', 1);
        app.use((req, _res, next) => {
            req.session = {
                portalIdentityVerified: true,
                portalClientIP: '41.59.10.20',
                onWifi: true,
                routerID: 'HB-RB2011',
                mac: 'AA:14:36:52:C5:94',
                hotbando_user: { id: 99, name: 'Balance User' }
            };
            next();
        });
        app.use('/api/hotspot', hotspotApi);

        const recent = await request(app).get('/api/hotspot/dashboard').set('x-forwarded-for', '41.59.10.20');
        expect(recent.status).toBe(200);
        expect(recent.body.balanceSource).toBe('radius_accounting');
        expect(recent.body.balanceFreshness).toBe('recent');
        expect(recent.body.balanceSyncedAt).toBeTruthy();
        expect(recent.body.routerStatus).toBeUndefined();
        expect(recent.body.routerMessage).toBeUndefined();
        expect(recent.body.connectedUsers).toBeUndefined();

        accountingAt = new Date(Date.now() - 10 * 60 * 1000).toISOString();
        const stale = await request(app).get('/api/hotspot/dashboard').set('x-forwarded-for', '41.59.10.20');
        expect(stale.status).toBe(200);
        expect(stale.body.balanceFreshness).toBe('stale');
        expect(stale.body.freeMB).toBe('5.00');
    });

    test('provisioning disables add-mac-cookie, grants write to hotbando-api, and keeps RB2011 package under 58000 bytes', () => {
        const serverPub = Buffer.alloc(32, 11).toString('base64');
        const prevPub = process.env.WG_SERVER_PUBLIC_KEY;
        const prevApi = process.env.MIKROTIK_API_PASSWORD;
        process.env.WG_SERVER_PUBLIC_KEY = serverPub;
        process.env.MIKROTIK_API_PASSWORD = 'ApiPassWord12345!';
        try {
            let isolatedProvision;
            jest.isolateModules(() => {
                isolatedProvision = require('../utils/routerProvision');
            });
            const script = isolatedProvision.generateProvisionScript({
                router: { router_name: 'RB2011', model: 'RB2011UiAS-2HnD', ssid: 'HotBando-Free-WiFi' },
                routerID: 'HB-50497DCD791C7089FD6C7A6FA2AA965239E04DCF',
                assignedIp: '10.60.0.2',
                credentials: { heartbeatToken: 'h'.repeat(43), pollToken: 'p'.repeat(43) },
                wireguard: {
                    routerPublicKey: Buffer.alloc(32, 12).toString('base64'),
                    routerPrivateKey: Buffer.alloc(32, 13).toString('base64'),
                    serverPublicKey: serverPub,
                    presharedKey: Buffer.alloc(32, 14).toString('base64')
                }
            });
            const pkg = isolatedProvision.createProvisioningPackage(script);
            expect(pkg.payloadBytes).toBeLessThan(58000);
            expect(script).toContain('add-mac-cookie=no');
            expect(script).toContain('policy=read,write,api,rest-api');
            const dashboardSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'views', 'hotspot', 'Dashboard.vue'), 'utf8');
            expect(dashboardSrc).not.toContain('ensureRouterAccess');
        } finally {
            if (prevPub === undefined) delete process.env.WG_SERVER_PUBLIC_KEY; else process.env.WG_SERVER_PUBLIC_KEY = prevPub;
            if (prevApi === undefined) delete process.env.MIKROTIK_API_PASSWORD; else process.env.MIKROTIK_API_PASSWORD = prevApi;
        }
    });
});
