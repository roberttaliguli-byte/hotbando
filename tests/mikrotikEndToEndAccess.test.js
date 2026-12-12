'use strict';

const express = require('express');
const request = require('supertest');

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
jest.mock('../utils/clickpesa', () => ({
    verifyClickPesaWebhookSignature: jest.fn(() => true),
    verifyWebhookChecksum: jest.fn(() => false),
    queryPaymentStatus: jest.fn(),
    queryPayoutStatus: jest.fn()
}));
jest.mock('../services/withdrawalPayouts', () => ({
    processWithdrawalPayouts: jest.fn(async () => {})
}));
jest.mock('../services/paymentReconciler', () => ({
    reconcilePayments: jest.fn(async () => {})
}));

const db = require('../config/database');
const routerProvision = require('../utils/routerProvision');
const portalIdentity = require('../utils/portalRouterIdentity');
const mikrotikService = require('../utils/mikrotik');
const expiryScheduler = require('../utils/expiryScheduler');
const hotspotController = require('../controllers/hotspotController');
const hotspotApi = require('../routes/hotspotApi');
const webhookCtrl = require('../controllers/clickpesaWebhookController');

describe('HotBando MikroTik A-Z provisioning, portal NAT, ad rewards & expiry enforcement', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        portalIdentity.clearObservedRouterPublicIps();
        db.execute.mockResolvedValue([[]]);
    });

    describe('1. Live RB2011 defconf firewall & multi-WAN fallback', () => {
        const script = routerProvision.generateProvisionScript({
            router: { router_name: 'MikroTik', model: 'RB2011UiAS-2HnD', ssid: 'HotBando WiFi' },
            routerID: 'HB-RB2011-LIVE',
            assignedIp: '10.60.0.3',
            credentials: { heartbeatToken: 'h'.repeat(43), pollToken: 'p'.repeat(43) },
            wireguard: {
                routerPublicKey: Buffer.alloc(32, 12).toString('base64'),
                routerPrivateKey: Buffer.alloc(32, 13).toString('base64'),
                serverPublicKey: SERVER_PUB,
                presharedKey: ''
            }
        });

        test('allows DHCP, HotSpot HTTP/HTTPS, and ICMP on bridge-hotbando without adding guest bridge to LAN list', () => {
            expect(script).toContain('/ip firewall filter remove [find comment="HotBando DHCP" and dynamic=no]');
            expect(script).toContain('/ip firewall filter remove [find comment="HotBando HotSpot input" and dynamic=no]');
            expect(script).toContain('/ip firewall filter add chain=input protocol=udp dst-port=67,68 in-interface=$hotspotIface action=accept place-before=0 comment="HotBando DHCP"');
            expect(script).toContain('/ip firewall filter add chain=input dst-address=10.5.50.1 protocol=tcp dst-port=80,443,64872-64875 in-interface=$hotspotIface action=accept place-before=0 comment="HotBando HotSpot input"');
            expect(script).toContain('/ip firewall filter add chain=input protocol=icmp in-interface=$hotspotIface action=accept place-before=0 comment="HotBando ICMP"');
            expect(script).not.toContain('interface="bridge-hotbando" list=LAN');
            expect(script).not.toContain('list=LAN interface="bridge-hotbando"');
        });

        test('isolates guest forward traffic from RFC1918 LAN/upstream subnets (HIGH-01) and bypasses FastTrack (MEDIUM-01)', () => {
            expect(script).toContain('/ip firewall filter remove [find comment="HotBando guest isolation" and dynamic=no]');
            expect(script).toContain('/ip firewall filter add chain=forward in-interface=$hotspotIface dst-address=10.0.0.0/8 action=drop place-before=0 comment="HotBando guest isolation"');
            expect(script).toContain('/ip firewall filter add chain=forward in-interface=$hotspotIface dst-address=172.16.0.0/12 action=drop place-before=0 comment="HotBando guest isolation"');
            expect(script).toContain('/ip firewall filter add chain=forward in-interface=$hotspotIface dst-address=192.168.0.0/16 action=drop place-before=0 comment="HotBando guest isolation"');
            expect(script).toContain('/ip firewall filter remove [find comment="HotBando no-fasttrack" and dynamic=no]');
            expect(script).toContain('/ip firewall filter add chain=forward src-address=10.5.50.0/24 connection-state=established,related action=accept place-before=$hbFt comment="HotBando no-fasttrack"');
            expect(script).toContain('/ip firewall filter add chain=forward dst-address=10.5.50.0/24 connection-state=established,related action=accept place-before=$hbFt comment="HotBando no-fasttrack"');
        });

        test('disables insecure telnet/ftp services and restricts www/api management access (HIGH-02)', () => {
            expect(script).toContain('/ip service set [find name="telnet"] disabled=yes');
            expect(script).toContain('/ip service set [find name="ftp"] disabled=yes');
            expect(script).toContain('/ip service set $hbWs address=$hbLanNets');
            expect(script).toContain('/ip service set $hbApiService disabled=no address=$hbLanNets');
        });

        test('keeps compacted provisioning packages safely below 58000 bytes for RB2011 and hAP ax2 (MEDIUM-02)', () => {
            const prevCommit = process.env.GIT_COMMIT;
            const prevApi = process.env.MIKROTIK_API_PASSWORD;
            const prevAdmin = process.env.HOTSPOT_ADMIN_PASSWORD;
            process.env.GIT_COMMIT = 'b5f9580900fc1eaf52aa76cf96bab3759429dd0b';
            process.env.MIKROTIK_API_PASSWORD = 'ApiPassWord12345!';
            process.env.HOTSPOT_ADMIN_PASSWORD = 'AdminPassWord12345!';
            try {
                let isolatedProvision;
                jest.isolateModules(() => {
                    isolatedProvision = require('../utils/routerProvision');
                });
                for (const model of ['RB2011UiAS-2HnD', 'hAP ax2']) {
                    const modelScript = isolatedProvision.generateProvisionScript({
                        router: { router_name: model, model, ssid: 'HotBando WiFi' },
                        routerID: 'HB-50497DCD791C7089FD6C7A6FA2AA965239E04DCF',
                        assignedIp: '10.60.0.12',
                        credentials: { heartbeatToken: 'h'.repeat(43), pollToken: 'p'.repeat(43) },
                        wireguard: {
                            routerPublicKey: Buffer.alloc(32, 12).toString('base64'),
                            routerPrivateKey: Buffer.alloc(32, 13).toString('base64'),
                            serverPublicKey: SERVER_PUB,
                            presharedKey: Buffer.alloc(32, 14).toString('base64')
                        }
                    });
                    const pkg = isolatedProvision.createProvisioningPackage(modelScript);
                    expect(pkg.payloadBytes).toBeLessThan(58000);
                    expect(modelScript).toContain('[:typeof $hbAGP] = "array"');
                    expect(modelScript).toContain('$hbPolOk = false');
                }
            } finally {
                if (prevCommit === undefined) delete process.env.GIT_COMMIT; else process.env.GIT_COMMIT = prevCommit;
                if (prevApi === undefined) delete process.env.MIKROTIK_API_PASSWORD; else process.env.MIKROTIK_API_PASSWORD = prevApi;
                if (prevAdmin === undefined) delete process.env.HOTSPOT_ADMIN_PASSWORD; else process.env.HOTSPOT_ADMIN_PASSWORD = prevAdmin;
            }
        });

        test('includes immediate-gw WAN detection fallback when custom WAN interface lacks WAN list membership', () => {
            expect(script).toContain('immediate-gw');
            expect(script).toContain(':if ($hbWanMatchedList = false)');
            expect(script).toContain('/interface find where name=$hbCand');
        });

        test('guards migration and post-check on HotBando DHCP and HotSpot input firewall rules', () => {
            const migrationStart = script.indexOf('# Radio bridge migration is deliberately delayed');
            const migrationSection = script.slice(migrationStart);
            expect(migrationSection).toContain(':local hbReadyDhcpInput');
            expect(migrationSection).toContain(':local hbReadyHttpInput');
            expect(migrationSection).toContain(':local hbFinalDhcpInput');
            expect(migrationSection).toContain(':local hbFinalHttpInput');
        });
    });

    describe('2. NAT-behind-MikroTik captive portal identity verification', () => {
        function buildSessionApp(session = {}) {
            const app = express();
            app.set('trust proxy', 1);
            app.use(express.json());
            app.use((req, _res, next) => {
                req.session = session;
                next();
            });
            app.use('/api/hotspot', hotspotApi);
            return app;
        }

        test('verifies phone behind router NAT using router-observed public IP + RouterOS local IP lease match', async () => {
            db.execute.mockResolvedValueOnce([[{
                id: 1, router_id: 'HB-RB2011', router_name: 'RB2011', status: 'online', is_active: 1,
                ssid: 'HotBando', latitude: null, longitude: null, location: 'Dar'
            }]]);
            portalIdentity.recordRouterObservedPublicIp('HB-RB2011', '41.59.10.20');

            const resolveSpy = jest.spyOn(mikrotikService, 'resolveClientMAC')
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce('AA:BB:CC:DD:EE:FF');

            const session = {};
            const res = await request(buildSessionApp(session))
                .get('/api/hotspot/session?router_id=HB-RB2011&mac=AA:BB:CC:DD:EE:FF&ip=10.5.50.100')
                .set('x-forwarded-for', '41.59.10.20');

            expect(res.status).toBe(200);
            expect(res.body).toMatchObject({
                routerID: 'HB-RB2011',
                mac: 'AA:BB:CC:DD:EE:FF',
                onWifi: true,
                identityStatus: 'verified'
            });
            expect(session.hotspotClientIP).toBe('10.5.50.100');
            expect(session.portalClientIP).toBe('41.59.10.20');
            expect(resolveSpy).toHaveBeenNthCalledWith(1, 'HB-RB2011', '41.59.10.20');
            expect(resolveSpy).toHaveBeenNthCalledWith(2, 'HB-RB2011', '10.5.50.100');
            resolveSpy.mockRestore();
        });

        test('rejects spoofed ?mac=&ip= from external IP that does not match router observed public IP', async () => {
            db.execute.mockResolvedValueOnce([[{
                id: 1, router_id: 'HB-RB2011', router_name: 'RB2011', status: 'online', is_active: 1,
                ssid: 'HotBando', latitude: null, longitude: null, location: 'Dar'
            }]]);
            portalIdentity.recordRouterObservedPublicIp('HB-RB2011', '41.59.10.20');

            const resolveSpy = jest.spyOn(mikrotikService, 'resolveClientMAC').mockResolvedValueOnce(null);
            const res = await request(buildSessionApp({}))
                .get('/api/hotspot/session?router_id=HB-RB2011&mac=AA:BB:CC:DD:EE:FF&ip=10.5.50.100')
                .set('x-forwarded-for', '198.51.100.99');

            expect(res.body).toMatchObject({ routerID: 'HB-RB2011', mac: '', onWifi: false, identityStatus: 'unavailable' });
            expect(resolveSpy).toHaveBeenCalledTimes(1);
            resolveSpy.mockRestore();
        });

        test('getDeviceStatus matches RouterOS hotspot active session IP using session.hotspotClientIP behind NAT', async () => {
            const connSpy = jest.spyOn(mikrotikService, 'getRouterConnection').mockResolvedValue({
                write: jest.fn().mockResolvedValue([
                    { 'mac-address': 'AA:BB:CC:DD:EE:FF', address: '10.5.50.100' }
                ])
            });
            const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
            await hotspotController.getDeviceStatus({
                ip: '41.59.10.20',
                session: {
                    hotbando_user: { id: 7 },
                    mac: 'AA:BB:CC:DD:EE:FF',
                    routerID: 'HB-RB2011',
                    onWifi: true,
                    portalIdentityVerified: true,
                    portalClientIP: '41.59.10.20',
                    hotspotClientIP: '10.5.50.100'
                }
            }, res);

            expect(res.statusCode).toBe(200);
            expect(res.body).toMatchObject({ success: true, connectionStatus: 'active_session', isConnectedToRouter: true });
            connSpy.mockRestore();
        });
    });

    describe('3. Advertisement reward verification, replay prevention & RouterOS byte grant', () => {
        function makeRes() {
            return { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
        }

        test('rejects completeAd without server-side ad_start marker', async () => {
            db.execute
                .mockResolvedValueOnce([[{ count: 0 }]])
                .mockResolvedValueOnce([[{ setting_value: '8' }]])
                .mockResolvedValueOnce([[{ id: 5, title: 'Ad', duration: 10, reward_bytes: 5242880 }]])
                .mockResolvedValueOnce([[{ total: 0 }]])
                .mockResolvedValueOnce([[{ setting_value: '80' }]]);

            const res = makeRes();
            await hotspotController.completeAd({
                ip: '41.59.10.20',
                headers: {},
                body: { ad_id: 5, watched_duration: 10 },
                session: { hotbando_user: { id: 10, free_bytes: 0 } }
            }, res);

            expect(res.body.success).toBe(false);
            expect(res.body.message).toMatch(/Tangazo halijaanza/i);
        });

        test('credits DB inside FOR UPDATE transaction using fresh locked balance and pushes bytes to router', async () => {
            const txConn = {
                beginTransaction: jest.fn(async () => {}),
                commit: jest.fn(async () => {}),
                rollback: jest.fn(async () => {}),
                release: jest.fn(),
                execute: jest.fn(async (sql) => {
                    if (/FROM users WHERE id = \? FOR UPDATE/i.test(sql)) {
                        return [[{ id: 10, free_bytes: 2 * 1024 * 1024, usage_until: null }]];
                    }
                    if (/COUNT\(\*\) as count FROM ad_views/i.test(sql)) return [[{ count: 1 }]];
                    if (/COALESCE\(SUM\(data_earned\)/i.test(sql)) return [[{ total: 5 * 1024 * 1024 }]];
                    return [[]];
                })
            };
            db.getConnection.mockResolvedValueOnce(txConn);
            db.execute
                .mockResolvedValueOnce([[{ count: 1 }]]) // initial views
                .mockResolvedValueOnce([[{ setting_value: '8' }]]) // daily_ad_limit
                .mockResolvedValueOnce([[{ id: 5, title: 'Promo Ad', duration: 10, reward_bytes: 10 * 1024 * 1024 }]]) // ad
                .mockResolvedValueOnce([[{ total: 5 * 1024 * 1024 }]]); // earnedToday

            // Subsequent calls inside/after tx: minPct, resolveRegisteredRouter
            db.execute
                .mockResolvedValueOnce([[{ setting_value: '80' }]])
                .mockResolvedValueOnce([[{ router_id: 'HB-RB2011' }]]);

            const addSpy = jest.spyOn(mikrotikService, 'addUserToRouter').mockResolvedValueOnce(true);
            const session = {
                hotbando_user: { id: 10, free_bytes: 0 }, // stale session value
                ad_start: { ad_id: 5, started_at: Date.now() - 12000 },
                mac: 'AA:BB:CC:DD:EE:FF',
                routerID: 'HB-RB2011',
                onWifi: true,
                portalIdentityVerified: true,
                portalClientIP: '41.59.10.20',
                hotspotClientIP: '10.5.50.100'
            };

            const res = makeRes();
            await hotspotController.completeAd({
                ip: '41.59.10.20',
                headers: { 'user-agent': 'TestBrowser' },
                body: { ad_id: 5, watched_duration: 10 },
                session
            }, res);

            expect(res.body.success).toBe(true);
            expect(res.body.addedMB).toBe(10);
            expect(res.body.totalMB).toBe(12); // fresh 2MB + 10MB reward = 12MB
            expect(res.body.routerConnected).toBe(true);
            expect(session.ad_start).toBeUndefined();
            expect(addSpy).toHaveBeenCalledWith('AA:BB:CC:DD:EE:FF', 'HB-RB2011', 0, 12 * 1024 * 1024);
            expect(txConn.commit).toHaveBeenCalledTimes(1);
            addSpy.mockRestore();
        });
    });

    describe('4. Customer internet expiry, quota exhaustion & local HotSpot user eviction', () => {
        test('expireUserOnRouter drops active session, local /ip/hotspot/user, and cached host entry', async () => {
            const write = jest.fn(async (cmd, args) => {
                if (cmd === '/ip/hotspot/active/print') {
                    return write.mock.calls.filter(c => c[0] === '/ip/hotspot/active/print').length === 1
                        ? [{ '.id': '*A1', 'mac-address': 'AA:BB:CC:DD:EE:FF', address: '10.5.50.100' }]
                        : [];
                }
                if (cmd === '/ip/hotspot/user/print' && args?.[0] === '?mac-address=AA:BB:CC:DD:EE:FF') {
                    return [{ '.id': '*U1', 'mac-address': 'AA:BB:CC:DD:EE:FF', name: 'AA:BB:CC:DD:EE:FF' }];
                }
                if (cmd === '/ip/hotspot/user/print' && args?.[0] === '?name=AA:BB:CC:DD:EE:FF') {
                    return [];
                }
                if (cmd === '/ip/hotspot/host/print') {
                    return [{ '.id': '*H1', 'mac-address': 'AA:BB:CC:DD:EE:FF' }];
                }
                return [];
            });
            const connSpy = jest.spyOn(mikrotikService, 'getRouterConnection').mockResolvedValue({ write });

            const ok = await mikrotikService._expireUserOnRouterImpl('aa-bb-cc-dd-ee-ff', 'HB-RB2011');
            expect(ok).toBe(true);
            expect(write).toHaveBeenCalledWith('/ip/hotspot/active/remove', ['=.id=*A1']);
            expect(write).toHaveBeenCalledWith('/ip/hotspot/user/remove', ['=.id=*U1']);
            expect(write).toHaveBeenCalledWith('/ip/hotspot/host/remove', ['=.id=*H1']);
            connSpy.mockRestore();
        });

        test('expiryScheduler kicks paid expired, paid data-exhausted, and free-data-exhausted active users', async () => {
            const past = new Date(Date.now() - 60000).toISOString();
            const future = new Date(Date.now() + 3600000).toISOString();
            db.execute
                .mockResolvedValueOnce([[
                    {
                        id: 1, name: 'TimeExpired', phone_number: '0711111111',
                        mac_address: '11:11:11:11:11:11', last_router_id: 'HB-RB2011',
                        usage_until: past, package: 'Day', paid_data_limit_bytes: 0, paid_bytes_remaining: 0, is_active: 1
                    },
                    {
                        id: 2, name: 'QuotaExhausted', phone_number: '0722222222',
                        mac_address: '22:22:22:22:22:22', last_router_id: 'HB-RB2011',
                        usage_until: future, package: '1GB', paid_data_limit_bytes: 1073741824, paid_bytes_remaining: 0, is_active: 1
                    }
                ]])
                .mockResolvedValueOnce([[
                    {
                        id: 3, name: 'FreeExhausted', phone_number: '0733333333',
                        mac_address: '33:33:33:33:33:33', last_router_id: 'HB-RB2011', free_bytes: 0
                    }
                ]])
                .mockResolvedValue([[]]);

            const expireSpy = jest.spyOn(mikrotikService, 'expireUserOnRouter').mockResolvedValue(true);
            await expiryScheduler.disconnectExpiredUsers();

            expect(expireSpy).toHaveBeenCalledTimes(3);
            expect(expireSpy).toHaveBeenCalledWith('11:11:11:11:11:11', 'HB-RB2011');
            expect(expireSpy).toHaveBeenCalledWith('22:22:22:22:22:22', 'HB-RB2011');
            expect(expireSpy).toHaveBeenCalledWith('33:33:33:33:33:33', 'HB-RB2011');

            const resetSqls = db.execute.mock.calls.map(([sql]) => sql).filter(s => /UPDATE users SET/i.test(s));
            expect(resetSqls.some(s => /package = 'KARIBU HOT BANDO'/.test(s))).toBe(true);
            expect(resetSqls.some(s => /last_free_used = NULL/.test(s))).toBe(true);
            expect(resetSqls.some(s => /free_bytes\s*=/.test(s))).toBe(false);
            expireSpy.mockRestore();
        });
    });

    describe('5. ClickPesa webhook duplicate & mismatch safety', () => {
        test('ignores duplicate already-processed webhook event without double-crediting', async () => {
            db.execute
                .mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' }))
                .mockResolvedValueOnce([[{ id: 91, status: 'processed' }]]);

            const payload = {
                event: 'PAYMENT RECEIVED',
                data: { orderReference: 'HB123', id: 'cp-999', amount: 1000, currency: 'TZS' }
            };
            const app = express();
            app.use((req, _res, next) => {
                req.body = payload;
                req.rawBody = Buffer.from(JSON.stringify(payload));
                next();
            });
            app.post('/webhook', webhookCtrl.handleWebhook);

            const res = await request(app).post('/webhook').set('x-clickpesa-signature', 'sig');
            expect(res.status).toBe(200);
            expect(res.body).toEqual({ status: 'received', duplicate: true });
            expect(db.getConnection).not.toHaveBeenCalled();
        });

        test('rejects forged webhook with invalid signature before touching database', async () => {
            const clickpesa = require('../utils/clickpesa');
            clickpesa.verifyClickPesaWebhookSignature.mockReturnValueOnce(false);
            clickpesa.verifyWebhookChecksum.mockReturnValueOnce(false);
            process.env.CLICKPESA_WEBHOOK_SECRET = 'whsec_test';
            const payload = {
                event: 'PAYMENT RECEIVED',
                data: { orderReference: 'HB123', id: 'cp-999', amount: 1000, currency: 'TZS' }
            };
            const app = express();
            app.use((req, _res, next) => {
                req.body = payload;
                req.rawBody = Buffer.from(JSON.stringify(payload));
                next();
            });
            app.post('/webhook', webhookCtrl.handleWebhook);

            const res = await request(app).post('/webhook').set('x-clickpesa-signature', 'bad-sig');
            delete process.env.CLICKPESA_WEBHOOK_SECRET;
            expect(res.status).toBe(401);
            expect(db.execute).not.toHaveBeenCalled();
        });
    });

    describe('6. Confirmation script safety & duplicate script idempotency guards', () => {
        test('generateConfirmationScript checks revision, DHCP, HotSpot, RADIUS, WG peer, handshake, and retries HTTPS status', () => {
            const confirm = routerProvision.generateConfirmationScript({
                routerID: 'HB-RB2011-LIVE',
                assignedIp: '10.60.0.3',
                expectedRevision: 'revdeadbeef1234',
                serverPublicKey: SERVER_PUB,
                serverIp: '10.60.0.1',
                credentials: { heartbeatToken: 'h'.repeat(43), pollToken: 'p'.repeat(43) }
            });
            expect(confirm).toContain('hotbando-config-revision.txt');
            expect(confirm).toContain('# HOTBANDO-CONFIG-APPLIED-V1');
            expect(confirm).toContain('/api/zero-touch/provision/status');
            expect(confirm).toContain('check-certificate=yes');
            expect(confirm).toContain(':for hbRetry from=1 to=3');
        });
    });
});
