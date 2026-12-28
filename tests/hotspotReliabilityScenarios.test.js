'use strict';

const express = require('express');
const request = require('supertest');
const path = require('path');
const fs = require('fs');

process.env.PUBLIC_BASE_URL = 'https://hotbandowifi.online';
process.env.SERVER_PUBLIC_HOST = 'hotbandowifi.online';
process.env.SERVER_PUBLIC_IP = '104.248.252.18';
process.env.WG_NETWORK = '10.60.0.0/24';
process.env.WG_SERVER_IP = '10.60.0.1';
process.env.WG_PORT = '51820';
process.env.RADIUS_SECRET = 'RadSec$Test"1';
process.env.RENDER_GIT_COMMIT = '3b9aef2566dabb559087fab971d6348d1bb5521b';

const SERVER_PUB = Buffer.alloc(32, 11).toString('base64');

jest.mock('../config/database', () => ({
    execute: jest.fn(async () => [[]]),
    query: jest.fn(async () => [[]]),
    getConnection: jest.fn()
}));
jest.mock('../utils/logger', () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn()
}));
jest.mock('../utils/wireguard', () => ({
    ensureServerKeys: jest.fn(() => ({ publicKey: Buffer.alloc(32, 11).toString('base64') })),
    listenPort: 51820,
    networkCidr: '10.60.0.0/24',
    serverIp: '10.60.0.1',
    generateKeyPair: jest.fn(() => ({ publicKey: 'RPUB', privateKey: 'RPRIV' })),
    generatePresharedKey: jest.fn(() => ''),
    getNextAvailableIp: jest.fn(async () => '10.60.0.3'),
    protectRouterKeyMaterial: jest.fn(async () => true),
    addPeerToServer: jest.fn(async () => ({ success: true, applied: true })),
    getServerStatus: jest.fn(async () => ({ running: true, identityVerified: true, peerHandshakes: {} }))
}));
jest.mock('../utils/adPolicy', () => ({
    LIVE_AD_SQL: 'is_active = 1',
    MAX_DAILY_AD_REWARD_BYTES: 500 * 1024 * 1024,
    purgeExpiredAds: jest.fn()
}));
jest.mock('../models/Campaign', () => ({
    recordAdCampaignCompletion: jest.fn(async () => {})
}));
jest.mock('../utils/pendingGrants', () => ({
    claimPendingGrants: jest.fn(async () => false),
    createGiftGrant: jest.fn(async () => {})
}));
jest.mock('../middleware/security', () => ({
    authRateLimit: (_req, _res, next) => next()
}));
jest.mock('../services/paymentFulfillment', () => ({
    fulfillOrder: jest.fn()
}));

const bcrypt = require('bcryptjs');
const db = require('../config/database');
const routerProvision = require('../utils/routerProvision');
const portalIdentity = require('../utils/portalRouterIdentity');
const mikrotikService = require('../utils/mikrotik');
const expiryScheduler = require('../utils/expiryScheduler');
const hotspotController = require('../controllers/hotspotController');
const hotspotApi = require('../routes/hotspotApi');
const captivePortal = require('../routes/captivePortal');

function makeRes() {
    return {
        statusCode: 200,
        redirectUrl: null,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
        send(body) { this.body = body; return this; },
        redirect(url) { this.redirectUrl = url; return this; }
    };
}

function makeSessionApp(sessionObj = {}) {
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
    app.use('/', captivePortal);
    return app;
}

describe('HotBando Customer Access & Captive Portal Scenarios A-N', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        portalIdentity.clearObservedRouterPublicIps();
        db.execute.mockResolvedValue([[]]);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test('Scenario A: RouterOS provisioning triggers portal cleanly without DNS-hijacking authorized OS probes, and signup yields 0 bytes', async () => {
        const script = routerProvision.generateProvisionScript({
            router: { router_name: 'RB2011', model: 'RB2011UiAS-2HnD', ssid: 'HotBando WiFi' },
            routerID: 'HB-RB2011-LIVE',
            assignedIp: '10.60.0.2',
            credentials: { heartbeatToken: 'h'.repeat(43), pollToken: 'p'.repeat(43) },
            wireguard: {
                routerPublicKey: Buffer.alloc(32, 12).toString('base64'),
                routerPrivateKey: Buffer.alloc(32, 13).toString('base64'),
                serverPublicKey: SERVER_PUB,
                presharedKey: ''
            }
        });

        expect(script).toContain('/ip dns static remove [find comment="HotBando captive"]');
        expect(script).not.toContain('/ip dns static add name="connectivitycheck.gstatic.com"');
        expect(script).not.toContain('/ip dns static add name="captive.apple.com"');
        expect(script).not.toContain('/ip dns static add name="msftconnecttest.com"');
        expect(script).toContain('/hotspot?router_id=HB-RB2011-LIVE&mac=\\$(mac)&ip=\\$(ip)');
        expect(script).toContain('/hotspot/dashboard?router_id=HB-RB2011-LIVE&mac=\\$(mac)&ip=\\$(ip)');

        const probeRes = await request(makeSessionApp({})).get('/generate_204');
        expect(probeRes.status).toBe(200);

        jest.spyOn(bcrypt, 'hash').mockResolvedValue('pw-hash');
        db.execute.mockImplementation(async (sql) => {
            if (/FROM users WHERE phone_number = \?/i.test(sql)) return [[]];
            if (/FROM mikrotiks WHERE router_id = \?/i.test(sql)) return [[{ router_id: 'HB-RB2011-LIVE' }]];
            if (/INSERT INTO users/i.test(sql)) return [{ insertId: 101 }];
            if (/SELECT \* FROM users WHERE id = \?/i.test(sql)) {
                return [[{ id: 101, name: 'New User', phone_number: '0711000001', role: 'customer', free_bytes: 0, is_active: 1 }]];
            }
            return [[]];
        });
        const regRes = makeRes();
        await hotspotController.register({
            ip: '41.59.10.20',
            query: {},
            headers: {},
            body: { name: 'New User', phone_number: '0711000001', password: 'secret123', password_confirm: 'secret123' },
            session: {
                portalIdentityVerified: true,
                portalClientIP: '41.59.10.20',
                hotspotClientIP: '10.5.50.104',
                routerID: 'HB-RB2011-LIVE',
                mac: '4E:7E:8C:EA:3C:FB',
                regenerate: (cb) => cb(null)
            }
        }, regRes);
        expect(regRes.body).toMatchObject({ success: true, routerConnected: false, freeBytes: 0 });
    });

    test('Scenario B: Customer logs in and connects with paid bundle to receive internet', async () => {
        jest.spyOn(bcrypt, 'compare').mockResolvedValue(true);
        const addSpy = jest.spyOn(mikrotikService, 'addUserToRouter').mockResolvedValue(true);
        const future = new Date(Date.now() + 7200 * 1000);
        db.execute.mockImplementation(async (sql) => {
            if (/SELECT \* FROM users WHERE phone_number = \?/i.test(sql)) {
                return [[{ id: 7, name: 'Paid Customer', phone_number: '0712000002', password: 'hash', role: 'customer', usage_until: future, free_bytes: 0, is_active: 1 }]];
            }
            if (/FROM mikrotiks WHERE router_id = \?/i.test(sql)) return [[{ router_id: 'HB-RB2011' }]];
            if (/SELECT \* FROM users WHERE id = \?/i.test(sql)) {
                return [[{ id: 7, name: 'Paid Customer', phone_number: '0712000002', usage_until: future, free_bytes: 0 }]];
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
        const loginRes = makeRes();
        await hotspotController.loginUser({
            ip: '41.59.10.20', query: {}, headers: {},
            body: { phone_number: '0712000002', password: 'secret123' },
            session
        }, loginRes);
        expect(loginRes.body).toMatchObject({ success: true, onWifi: true, mac: '4E:7E:8C:EA:3C:FB', routerID: 'HB-RB2011' });
        expect(session.onWifi).toBe(true);

        const connectRes = makeRes();
        await hotspotController.connect({ ip: '41.59.10.20', query: {}, headers: {}, session }, connectRes);
        expect(connectRes.body).toMatchObject({ success: true, routerConnected: true, type: 'premium' });
        expect(addSpy).toHaveBeenCalledWith('4E:7E:8C:EA:3C:FB', 'HB-RB2011', expect.any(Number), 0, false);
    });

    test('Scenario C: Customer completes an advert, binds MAC inside tx BEFORE addUserToRouter, and gets internet', async () => {
        const txConn = {
            beginTransaction: jest.fn(async () => {}),
            commit: jest.fn(async () => {}),
            rollback: jest.fn(async () => {}),
            release: jest.fn(),
            execute: jest.fn(async (sql) => {
                if (/FROM users WHERE id = \? FOR UPDATE/i.test(sql)) return [[{ id: 5, free_bytes: 0, usage_until: null }]];
                if (/COUNT\(\*\) as count FROM ad_views/i.test(sql)) return [[{ count: 0 }]];
                if (/COALESCE\(SUM\(data_earned\)/i.test(sql)) return [[{ total: 0 }]];
                return [[]];
            })
        };
        db.getConnection.mockResolvedValueOnce(txConn);
        db.execute
            .mockResolvedValueOnce([[{ count: 0 }]])
            .mockResolvedValueOnce([[{ setting_value: '8' }]])
            .mockResolvedValueOnce([[{ id: 1, title: 'Hellow', duration: 18, reward_bytes: 15728640 }]])
            .mockResolvedValueOnce([[{ total: 0 }]])
            .mockResolvedValueOnce([[{ setting_value: '80' }]])
            .mockResolvedValueOnce([[{ router_id: 'HB-RB2011' }]]);

        const addSpy = jest.spyOn(mikrotikService, 'addUserToRouter').mockResolvedValueOnce(true);
        const session = {
            hotbando_user: { id: 5, free_bytes: 0, mac_address: null, last_router_id: null },
            ad_start: { ad_id: 1, started_at: Date.now() - 20000, token: 'tok-ad-1' },
            mac: '4E:7E:8C:EA:3C:FB',
            routerID: 'HB-RB2011',
            onWifi: true,
            portalIdentityVerified: true,
            portalClientIP: '41.59.10.20',
            hotspotClientIP: '10.5.50.104'
        };
        const res = makeRes();
        await hotspotController.completeAd({
            ip: '41.59.10.20',
            headers: { 'user-agent': 'AndroidPhone' },
            body: { ad_id: 1, watched_duration: 18, completion_token: 'tok-ad-1' },
            session
        }, res);

        expect(res.body).toMatchObject({ success: true, addedMB: 15, totalMB: 15, routerConnected: true, pendingRouter: false });
        const bindSql = txConn.execute.mock.calls.find(([sql]) => /UPDATE users SET mac_address = \?, last_router_id = \?/i.test(sql));
        expect(bindSql).toBeDefined();
        expect(bindSql[1]).toEqual(['4E:7E:8C:EA:3C:FB', 'HB-RB2011', 5]);
        expect(addSpy).toHaveBeenCalledWith('4E:7E:8C:EA:3C:FB', 'HB-RB2011', 0, 15728640);
    });

    test('Scenario D: Customer watches ad but RouterOS authorization fails -> reports pendingRouter honestly without false unlock', async () => {
        const txConn = {
            beginTransaction: jest.fn(async () => {}),
            commit: jest.fn(async () => {}),
            rollback: jest.fn(async () => {}),
            release: jest.fn(),
            execute: jest.fn(async (sql) => {
                if (/FROM users WHERE id = \? FOR UPDATE/i.test(sql)) return [[{ id: 5, free_bytes: 0, usage_until: null }]];
                if (/COUNT\(\*\) as count FROM ad_views/i.test(sql)) return [[{ count: 0 }]];
                if (/COALESCE\(SUM\(data_earned\)/i.test(sql)) return [[{ total: 0 }]];
                return [[]];
            })
        };
        db.getConnection.mockResolvedValueOnce(txConn);
        db.execute
            .mockResolvedValueOnce([[{ count: 0 }]])
            .mockResolvedValueOnce([[{ setting_value: '8' }]])
            .mockResolvedValueOnce([[{ id: 1, title: 'Hellow', duration: 18, reward_bytes: 15728640 }]])
            .mockResolvedValueOnce([[{ total: 0 }]])
            .mockResolvedValueOnce([[{ setting_value: '80' }]])
            .mockResolvedValueOnce([[{ router_id: 'HB-RB2011' }]]);

        jest.spyOn(mikrotikService, 'addUserToRouter').mockResolvedValueOnce(false);
        const res = makeRes();
        await hotspotController.completeAd({
            ip: '41.59.10.20',
            headers: { 'user-agent': 'AndroidPhone' },
            body: { ad_id: 1, watched_duration: 18 },
            session: {
                hotbando_user: { id: 5, free_bytes: 0 },
                ad_start: { ad_id: 1, started_at: Date.now() - 20000 },
                mac: '4E:7E:8C:EA:3C:FB',
                routerID: 'HB-RB2011',
                onWifi: true,
                portalIdentityVerified: true,
                portalClientIP: '41.59.10.20',
                hotspotClientIP: '10.5.50.104'
            }
        }, res);

        expect(res.body.success).toBe(true);
        expect(res.body.routerConnected).toBe(false);
        expect(res.body.pendingRouter).toBe(true);
        expect(res.body.message).toMatch(/router itakapounganishwa/i);
    });

    test('Scenario E & F: Customer disconnects (including NAT alias IP), FreeRADIUS auth rejects raw reconnect without fresh portal connect', async () => {
        const write = jest.fn(async (cmd) => {
            if (cmd === '/ip/hotspot/active/print') {
                return write.mock.calls.filter(c => c[0] === '/ip/hotspot/active/print').length <= 2
                    ? [{ '.id': '*A9', 'mac-address': '4E:7E:8C:EA:3C:FB', address: '10.5.50.105' }]
                    : [];
            }
            return [];
        });
        jest.spyOn(mikrotikService, 'getRouterConnection').mockResolvedValue({ write });

        const res = makeRes();
        await hotspotController.disconnect({
            ip: '41.59.10.20',
            session: {
                hotbando_user: { id: 5, name: 'Rob' },
                mac: '4E:7E:8C:EA:3C:FB',
                routerID: 'HB-RB2011',
                onWifi: true,
                portalIdentityVerified: true,
                portalClientIP: '41.59.10.20',
                hotspotClientIP: '10.5.50.104',
                hotspotClientAliases: ['10.5.50.104', '10.5.50.105']
            }
        }, res);

        expect(res.body).toMatchObject({ success: true, connectionStatus: 'disconnected' });
        expect(write).toHaveBeenCalledWith('/ip/hotspot/active/remove', ['=.id=*A9']);

        const authPl = fs.readFileSync(path.join(__dirname, '..', 'freeradius', 'perl', 'hotbando_auth.pl'), 'utf8');
        expect(authPl).toContain('u.portal_connect_until IS NOT NULL');
        expect(authPl).toContain('_consume_portal_mac_grant');
    });

    test('Scenario G: Package expiry revokes RouterOS session/host and resets DB entitlement', async () => {
        const expired = new Date(Date.now() - 60000).toISOString();
        db.execute
            .mockResolvedValueOnce([[{
                id: 9, name: 'Expired', phone_number: '0799000009',
                mac_address: 'AA:BB:CC:DD:EE:09', last_router_id: 'HB-RB2011',
                usage_until: expired, package: 'Daily', paid_data_limit_bytes: 0, paid_bytes_remaining: 0, is_active: 1
            }]])
            .mockResolvedValueOnce([[]])
            .mockResolvedValue([[]]);
        const expireSpy = jest.spyOn(mikrotikService, 'expireUserOnRouter').mockResolvedValue(true);

        await expiryScheduler.disconnectExpiredUsers();
        expect(expireSpy).toHaveBeenCalledWith('AA:BB:CC:DD:EE:09', 'HB-RB2011');
        expect(db.execute.mock.calls.some(([sql]) => /SET package = 'KARIBU HOT BANDO', usage_until = NULL/i.test(sql))).toBe(true);
    });

    test('Scenario H & I: Dashboard & device-status accurately resolve Universal Client NAT to-address while connected and handle zero entitlement', async () => {
        const write = jest.fn(async (cmd) => {
            if (cmd === '/ip/hotspot/active/print') {
                return [{ '.id': '*A1', 'mac-address': '4E:7E:8C:EA:3C:FB', address: '10.5.50.105' }];
            }
            if (cmd === '/ip/hotspot/host/print') {
                return [{ '.id': '*H1', 'mac-address': '4E:7E:8C:EA:3C:FB', address: '10.5.50.104', 'to-address': '10.5.50.105' }];
            }
            return [];
        });
        jest.spyOn(mikrotikService, 'getRouterConnection').mockResolvedValue({ write });

        const statusRes = makeRes();
        await hotspotController.getDeviceStatus({
            ip: '41.59.10.20',
            session: {
                hotbando_user: { id: 5 },
                mac: '4E:7E:8C:EA:3C:FB',
                routerID: 'HB-RB2011',
                onWifi: true,
                portalIdentityVerified: true,
                portalClientIP: '41.59.10.20',
                hotspotClientIP: '10.5.50.104'
            }
        }, statusRes);
        expect(statusRes.statusCode).toBe(200);
        expect(statusRes.body).toMatchObject({ success: true, connectionStatus: 'active_session', isConnectedToRouter: true });

        db.execute.mockImplementation(async (sql) => {
            if (/SELECT \* FROM users WHERE id = \?/i.test(sql)) {
                return [[{ id: 12, name: 'No Data', phone_number: '0700000012', package: 'KARIBU HOT BANDO', moneyspent: 0, free_bytes: 0, paid_bytes_remaining: 0, paid_data_limit_bytes: 0, usage_until: null }]];
            }
            if (/FROM ad_views/i.test(sql)) return [[{ count: 0 }]];
            if (/FROM system_settings/i.test(sql)) return [[{ setting_value: '8' }]];
            return [[]];
        });
        const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
        expect(indexSrc).not.toContain("app.get('/hotspot/dashboard', ensureWiFiAuth, serveSPA)");
        expect(indexSrc).toContain("app.get(['/hotspot', '/hotspot/*'], serveSPA)");

        const dashRes = await request(makeSessionApp({
            portalIdentityVerified: true, portalClientIP: '41.59.10.20',
            onWifi: true, routerID: 'HB-RB2011', mac: '4E:7E:8C:EA:3C:FB',
            hotbando_user: { id: 12, name: 'No Data' }
        })).get('/api/hotspot/dashboard').set('x-forwarded-for', '41.59.10.20');
        expect(dashRes.status).toBe(200);
        expect(dashRes.body).toMatchObject({ isActive: false, freeMB: '0.00', paidMB: '0.00' });
    });

    test('Scenario J: addUserToRouter removes stale local HotSpot user, active session, and cached host entry', async () => {
        const write = jest.fn(async (cmd) => {
            if (cmd === '/ip/hotspot/profile/print') return [{ '.id': '*P1', name: 'hotbando-profile', 'login-by': 'http-pap,http-chap,mac', 'mac-auth-mode': 'mac-as-username-and-password' }];
            if (cmd === '/ip/hotspot/user/print') return [{ '.id': '*U9', name: '4E:7E:8C:EA:3C:FB' }];
            if (cmd === '/ip/hotspot/active/print') return [{ '.id': '*A9', 'mac-address': '4E:7E:8C:EA:3C:FB' }];
            if (cmd === '/ip/hotspot/host/print') return [{ '.id': '*H9', 'mac-address': '4E:7E:8C:EA:3C:FB' }];
            return [];
        });
        jest.spyOn(mikrotikService, 'getRouterConnection').mockResolvedValue({ write });

        const ok = await mikrotikService._addUserToRouterImpl('4E:7E:8C:EA:3C:FB', 'HB-RB2011', 0, 15728640);
        expect(ok).toBe(true);
        expect(write).toHaveBeenCalledWith('/ip/hotspot/user/remove', ['=.id=*U9']);
        expect(write).toHaveBeenCalledWith('/ip/hotspot/active/remove', ['=.id=*A9']);
        expect(write).toHaveBeenCalledWith('/ip/hotspot/host/remove', ['=.id=*H9']);
    });

    test('Scenario K: Switching mobile data <-> Wi-Fi provides gateway redirect hint when on observed router WAN IP without query params, never bypassing MAC verification', async () => {
        portalIdentity.recordRouterObservedPublicIp('HB-RB2011', '41.59.10.20');

        const mobileRes = await request(makeSessionApp({}))
            .get('/api/hotspot/session')
            .set('x-forwarded-for', '198.51.100.55');
        expect(mobileRes.body).toMatchObject({ onWifi: false, identityStatus: 'unverified', portalRedirectHint: null });

        const wifiBookmarkRes = await request(makeSessionApp({}))
            .get('/api/hotspot/session')
            .set('x-forwarded-for', '41.59.10.20');
        expect(wifiBookmarkRes.body).toMatchObject({
            onWifi: false,
            identityStatus: 'unverified',
            portalRedirectHint: 'http://10.5.50.1/status'
        });
    });

    test('Scenario L: Duplicate advert-completion retry with same completion_token is idempotent without double-crediting', async () => {
        const txConn = {
            beginTransaction: jest.fn(async () => {}),
            commit: jest.fn(async () => {}),
            rollback: jest.fn(async () => {}),
            release: jest.fn(),
            execute: jest.fn(async (sql) => {
                if (/FROM users WHERE id = \? FOR UPDATE/i.test(sql)) return [[{ id: 5, free_bytes: 0, usage_until: null }]];
                if (/COUNT\(\*\) as count FROM ad_views/i.test(sql)) return [[{ count: 0 }]];
                if (/COALESCE\(SUM\(data_earned\)/i.test(sql)) return [[{ total: 0 }]];
                return [[]];
            })
        };
        db.getConnection.mockResolvedValueOnce(txConn);
        db.execute
            .mockResolvedValueOnce([[{ count: 0 }]])
            .mockResolvedValueOnce([[{ setting_value: '8' }]])
            .mockResolvedValueOnce([[{ id: 1, title: 'Hellow', duration: 18, reward_bytes: 15728640 }]])
            .mockResolvedValueOnce([[{ total: 0 }]])
            .mockResolvedValueOnce([[{ setting_value: '80' }]])
            .mockResolvedValueOnce([[{ router_id: 'HB-RB2011' }]]);
        jest.spyOn(mikrotikService, 'addUserToRouter').mockResolvedValueOnce(true);

        const session = {
            hotbando_user: { id: 5, free_bytes: 0 },
            ad_start: { ad_id: 1, started_at: Date.now() - 20000, token: 'tok-once' },
            mac: '4E:7E:8C:EA:3C:FB',
            routerID: 'HB-RB2011',
            onWifi: true,
            portalIdentityVerified: true,
            portalClientIP: '41.59.10.20',
            hotspotClientIP: '10.5.50.104'
        };

        const firstRes = makeRes();
        await hotspotController.completeAd({
            ip: '41.59.10.20', headers: {},
            body: { ad_id: 1, watched_duration: 18, completion_token: 'tok-once' },
            session
        }, firstRes);
        expect(firstRes.body).toMatchObject({ success: true, addedMB: 15, totalMB: 15 });

        const dupRes = makeRes();
        await hotspotController.completeAd({
            ip: '41.59.10.20', headers: {},
            body: { ad_id: 1, watched_duration: 18, completion_token: 'tok-once' },
            session
        }, dupRes);
        expect(dupRes.body).toMatchObject({ success: true, alreadyCompleted: true, duplicate: true, addedMB: 0, totalMB: 15 });
        expect(db.getConnection).toHaveBeenCalledTimes(1);
    });

    test('Scenario M: Configured router marked offline in WG metadata still permits fast API recovery check', () => {
        const mikrotikSrc = fs.readFileSync(path.join(__dirname, '..', 'utils', 'mikrotik.js'), 'utf8');
        expect(mikrotikSrc).toContain('if (isMarkedOffline && !isConfiguredRouter)');
        expect(mikrotikSrc).toContain('const connectTimeoutMs = isMarkedOffline ? 2500 : 5000');
    });

    test('Scenario N: Multiple devices sharing one account transfer active MAC binding cleanly to the current verified device', async () => {
        jest.spyOn(bcrypt, 'compare').mockResolvedValue(true);
        db.execute.mockImplementation(async (sql) => {
            if (/SELECT \* FROM users WHERE phone_number = \?/i.test(sql)) {
                return [[{ id: 7, name: 'Shared User', phone_number: '0712000002', mac_address: 'AA:AA:AA:AA:AA:AA', last_router_id: 'HB-A', password: 'hash', role: 'customer', is_active: 1 }]];
            }
            if (/FROM mikrotiks WHERE router_id = \?/i.test(sql)) return [[{ router_id: 'HB-B' }]];
            return [[]];
        });

        const session = {
            portalIdentityVerified: true,
            portalClientIP: '41.59.10.21',
            hotspotClientIP: '10.5.50.110',
            routerID: 'HB-B',
            mac: 'BB:BB:BB:BB:BB:BB',
            regenerate: (cb) => cb(null)
        };
        const res = makeRes();
        await hotspotController.loginUser({
            ip: '41.59.10.21', query: {}, headers: {},
            body: { phone_number: '0712000002', password: 'secret123' },
            session
        }, res);

        expect(res.body).toMatchObject({ success: true, onWifi: true, mac: 'BB:BB:BB:BB:BB:BB', routerID: 'HB-B' });
        expect(session.mac).toBe('BB:BB:BB:BB:BB:BB');
        expect(session.routerID).toBe('HB-B');
        expect(session.hotbando_user.mac_address).toBe('BB:BB:BB:BB:BB:BB');
    });
});
