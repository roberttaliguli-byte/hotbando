const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');

jest.mock('../config/database', () => ({
    execute: jest.fn(),
    getConnection: jest.fn()
}));

const db = require('../config/database');
const hotspotApi = require('../routes/hotspotApi');

function makeHotspotApp(sessionOverrides = {}) {
    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json());
    app.use((req, _res, next) => {
        req.session = {
            portalIdentityVerified: true,
            portalClientIP: '41.59.10.20',
            onWifi: true,
            routerID: 'HB-RB3011',
            mac: '4E:7E:8C:EA:3C:FB',
            hotbando_user: { id: 99, name: 'Mteja Halisi', phone_number: '0712000099' },
            ...sessionOverrides
        };
        next();
    });
    app.use('/api/hotspot', hotspotApi);
    return app;
}

describe('master_04 Customer Dashboard Truthfulness, Social Interactions & Seamless Portal Flow', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('/dashboard and /usage report paidMB 0.00 and remainingSeconds 0 when capped paid bundle is exhausted on backend', async () => {
        const futureUntil = new Date(Date.now() + 3600 * 1000).toISOString();
        const exhaustedPaidRow = {
            id: 99,
            name: 'Mteja Halisi',
            phone_number: '0712000099',
            package: '1GB Kila Siku',
            moneyspent: 1000,
            free_bytes: 0,
            paid_bytes_remaining: 0,
            paid_data_limit_bytes: 1073741824, // 1 GB cap now exhausted
            usage_start: new Date(Date.now() - 1800 * 1000).toISOString(),
            usage_until: futureUntil,
            is_active: 1
        };

        db.execute.mockImplementation(async (sql) => {
            if (/SELECT \* FROM users WHERE id = \?/i.test(sql)) return [[exhaustedPaidRow]];
            if (/SELECT free_bytes, paid_bytes_remaining/i.test(sql)) return [[exhaustedPaidRow]];
            if (/FROM ad_views/i.test(sql)) return [[{ count: 1 }]];
            if (/FROM system_settings/i.test(sql)) return [[{ setting_value: '8' }]];
            if (/FROM radius_usage_sessions/i.test(sql)) return [[{ last_accounting_at: new Date().toISOString() }]];
            return [[]];
        });

        const app = makeHotspotApp();
        const dash = await request(app).get('/api/hotspot/dashboard').set('x-forwarded-for', '41.59.10.20');
        expect(dash.status).toBe(200);
        expect(dash.headers['cache-control']).toContain('no-store');
        expect(dash.body.isActive).toBe(false);
        expect(dash.body.paidActive).toBe(false);
        expect(dash.body.freeActive).toBe(false);
        expect(dash.body.hasActiveBalance).toBe(false);
        expect(dash.body.paidMB).toBe('0.00');
        expect(dash.body.remainingSeconds).toBe(0);
        expect(dash.body.remainingTime).toBe('Hakuna muda uliobaki');

        const usage = await request(app).get('/api/hotspot/usage').set('x-forwarded-for', '41.59.10.20');
        expect(usage.status).toBe(200);
        expect(usage.headers['cache-control']).toContain('no-store');
        expect(usage.body.isActive).toBe(false);
        expect(usage.body.paidActive).toBe(false);
        expect(usage.body.hasActiveBalance).toBe(false);
        expect(usage.body.paidMB).toBe('0.00');
        expect(usage.body.remainingSeconds).toBe(0);
        expect(usage.body.remainingTime).toBe('Hakuna muda uliobaki');
    });

    test('/dashboard exposes freeActive while hiding zeroed paid quota and inactive accounts return zero balance', async () => {
        const futureUntil = new Date(Date.now() + 3600 * 1000).toISOString();
        const freeOnlyRow = {
            id: 100,
            name: 'Free Only',
            phone_number: '0712000100',
            package: '1GB Kila Siku',
            moneyspent: 1000,
            free_bytes: 20 * 1024 * 1024,
            paid_bytes_remaining: 0,
            paid_data_limit_bytes: 1073741824,
            usage_until: futureUntil,
            is_active: 1
        };
        const suspendedRow = { ...freeOnlyRow, id: 101, is_active: 0 };

        db.execute.mockImplementation(async (sql, params) => {
            if (/SELECT \* FROM users WHERE id = \?/i.test(sql)) {
                return [[params?.[0] === 101 ? suspendedRow : freeOnlyRow]];
            }
            if (/FROM ad_views/i.test(sql)) return [[{ count: 2 }]];
            if (/FROM system_settings/i.test(sql)) return [[{ setting_value: '8' }]];
            return [[]];
        });

        const freeDash = await request(makeHotspotApp({ hotbando_user: { id: 100, name: 'Free Only' } }))
            .get('/api/hotspot/dashboard')
            .set('x-forwarded-for', '41.59.10.20');
        expect(freeDash.status).toBe(200);
        expect(freeDash.body.paidActive).toBe(false);
        expect(freeDash.body.freeActive).toBe(true);
        expect(freeDash.body.hasActiveBalance).toBe(true);
        expect(freeDash.body.paidMB).toBe('0.00');
        expect(freeDash.body.freeMB).toBe('20.00');
        expect(freeDash.body.remainingSeconds).toBe(0);

        const suspDash = await request(makeHotspotApp({ hotbando_user: { id: 101, name: 'Suspended' } }))
            .get('/api/hotspot/dashboard')
            .set('x-forwarded-for', '41.59.10.20');
        expect(suspDash.status).toBe(200);
        expect(suspDash.body.accountActive).toBe(false);
        expect(suspDash.body.hasActiveBalance).toBe(false);
        expect(suspDash.body.paidMB).toBe('0.00');
        expect(suspDash.body.freeMB).toBe('0.00');
        expect(suspDash.body.remainingSeconds).toBe(0);
    });

    test('POST /social-feed/:adId/share increments real shares_count and tolerates missing column', async () => {
        db.execute.mockImplementation(async (sql) => {
            if (/SELECT \* FROM ads WHERE id = \?/i.test(sql)) return [[{ id: 14, title: 'Azam TV', shares_count: 4 }]];
            if (/UPDATE ads SET shares_count/i.test(sql)) return [{ affectedRows: 1 }];
            if (/SELECT shares_count FROM ads WHERE id = \?/i.test(sql)) return [[{ shares_count: 5 }]];
            return [[]];
        });

        const res = await request(makeHotspotApp())
            .post('/api/hotspot/social-feed/14/share')
            .set('x-forwarded-for', '41.59.10.20');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, adId: 14, sharesCount: 5 });

        // Graceful fallback when shares_count column hasn't migrated yet
        db.execute.mockImplementation(async (sql) => {
            if (/SELECT \* FROM ads WHERE id = \?/i.test(sql)) return [[{ id: 14, title: 'Azam TV' }]];
            if (/UPDATE ads SET shares_count/i.test(sql)) {
                const err = new Error('Unknown column shares_count');
                err.code = 'ER_BAD_FIELD_ERROR';
                throw err;
            }
            return [[]];
        });
        const fallbackRes = await request(makeHotspotApp())
            .post('/api/hotspot/social-feed/14/share')
            .set('x-forwarded-for', '41.59.10.20');
        expect(fallbackRes.status).toBe(200);
        expect(fallbackRes.body).toEqual({ success: true, adId: 14, sharesCount: 1 });
    });

    test('Social feed parity, seamless WebView-to-browser handoff, and customer Swahili copy', () => {
        const repoRoot = path.join(__dirname, '..');
        const dashSrc = fs.readFileSync(path.join(repoRoot, 'frontend/src/views/hotspot/Dashboard.vue'), 'utf8');
        const gateSrc = fs.readFileSync(path.join(repoRoot, 'frontend/src/components/MandatoryInstallGate.vue'), 'utf8');
        const loginSrc = fs.readFileSync(path.join(repoRoot, 'frontend/src/views/hotspot/Login.vue'), 'utf8');
        const signupSrc = fs.readFileSync(path.join(repoRoot, 'frontend/src/views/hotspot/Signup.vue'), 'utf8');
        const layoutSrc = fs.readFileSync(path.join(repoRoot, 'frontend/src/layouts/HotspotLayout.vue'), 'utf8');

        // Dashboard backend truthfulness & fast connected sync
        expect(dashSrc).toContain('paidActive');
        expect(dashSrc).toContain('hasActiveBalance');
        expect(dashSrc).toContain('liveUsageSyncTimer');
        expect(dashSrc).toContain("paidMB.value = '0.00'");
        expect(dashSrc).toContain('applyRewardSnapshot');
        expect(dashSrc).toContain('useHotspotI18n');

        // Shared English / Swahili setting applies across all customer hotspot views
        for (const rel of [
            'frontend/src/layouts/HotspotLayout.vue',
            'frontend/src/components/MandatoryInstallGate.vue',
            'frontend/src/views/hotspot/Login.vue',
            'frontend/src/views/hotspot/Signup.vue',
            'frontend/src/views/hotspot/Ads.vue',
            'frontend/src/views/hotspot/Subscribe.vue',
            'frontend/src/views/hotspot/Index.vue'
        ]) {
            const viewSrc = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
            expect(viewSrc).toContain('useHotspotI18n');
        }

        // Admin device location & sensor UI present
        const adminDashSrc = fs.readFileSync(path.join(repoRoot, 'frontend/src/views/admin/Dashboard.vue'), 'utf8');
        const adminRoutersSrc = fs.readFileSync(path.join(repoRoot, 'frontend/src/views/admin/Routers.vue'), 'utf8');
        expect(adminDashSrc).toContain('admin-device-locations');
        expect(adminDashSrc).toContain('routerLocations');
        expect(adminRoutersSrc).toContain('captureDeviceGps');
        expect(adminRoutersSrc).toContain('Device GPS Coordinates');

        // Social feed Search / Like / Comment / Share parity
        expect(dashSrc).toContain('searchSuggestions');
        expect(dashSrc).toContain('applySearchChip');
        expect(dashSrc).toContain('handleFeedMediaTap');
        expect(dashSrc).toContain('floating-heart');
        expect(dashSrc).toContain('play-ripple');
        expect(dashSrc).toContain('replyToAdComment');
        expect(dashSrc).toContain('toggleCommentLocalLike');
        expect(dashSrc).toContain('/social-feed/${ad.id}/share');
        expect(dashSrc).toContain('bumpBalancePill');

        // Non-blocking seamless captive-portal handoff & clean Swahili UX
        expect(gateSrc).toContain('isEmbeddedWebView.value) return false');
        expect(gateSrc).toContain('hb_auto_browser_handoff');
        expect(gateSrc).toContain('Endelea Kwenye Huduma');
        expect(gateSrc).not.toContain('Dirisha hili la WiFi haliruhusu');
        expect(gateSrc).not.toContain('Hatua ya Lazima');

        expect(loginSrc).toContain('Ingia Kwenye Akaunti');
        expect(loginSrc).not.toContain('Connect to HotBando WiFi');
        expect(signupSrc).toContain('Fungua Akaunti');
        expect(signupSrc).not.toContain('Already have account?');
        expect(layoutSrc).toContain('Nyumbani');
        expect(layoutSrc).toContain('Vifurushi');
    });

    test('/dashboard exposes recommendationWindow & zeroes adsRemaining when wave cooldown is active', async () => {
        const recentTs = new Date(Date.now() - 2 * 60 * 1000).toISOString();
        db.execute.mockImplementation(async (sql) => {
            if (/SELECT \* FROM users WHERE id = \?/i.test(sql)) {
                return [[{
                    id: 99,
                    name: 'Wave User',
                    phone_number: '0712000099',
                    package: 'KARIBU HOT BANDO',
                    moneyspent: 0,
                    free_bytes: 500 * 1024 * 1024,
                    paid_bytes_remaining: 0,
                    paid_data_limit_bytes: 0,
                    usage_until: null,
                    is_active: 1
                }]];
            }
            if (/COUNT\(\*\) as count FROM ad_views/i.test(sql)) return [[{ count: 3 }]];
            if (/FROM system_settings/i.test(sql)) return [[{ setting_value: '8' }]];
            if (/FROM ad_views\s+WHERE user_id = \? AND created_at/i.test(sql)) {
                return [[{ ad_id: 1, data_earned: 500 * 1024 * 1024, created_at: recentTs }]];
            }
            if (/FROM ad_cta_events/i.test(sql)) return [[]];
            return [[]];
        });

        const dash = await request(makeHotspotApp()).get('/api/hotspot/dashboard').set('x-forwarded-for', '41.59.10.20');
        expect(dash.status).toBe(200);
        expect(dash.body.freeMB).toBe('500.00');
        expect(dash.body.freeActive).toBe(true);
        expect(dash.body.hasActiveBalance).toBe(true);
        expect(dash.body.adsRemaining).toBe(0);
        expect(dash.body.canWatchAds).toBe(false);
        expect(dash.body.recommendationWindow).toMatchObject({
            capMB: 500,
            earnedMB: 500,
            remainingMB: 0,
            cooldownActive: true
        });
    });

    test('Admin settings update accepts { id, setting_value } and router location update persists sensor coordinates', async () => {
        const adminController = require('../controllers/adminController');
        db.execute.mockImplementation(async (sql) => {
            if (/SELECT \* FROM mikrotiks WHERE id = \?/i.test(sql)) {
                return [[{
                    id: 7,
                    router_id: 'HB-TEST',
                    router_name: 'RB3011',
                    host: '10.60.0.2',
                    port: 8728,
                    user: 'admin',
                    ssid: 'HotBando-Free-WiFi',
                    status: 'online',
                    latitude: null,
                    longitude: null
                }]];
            }
            return [{ affectedRows: 1 }];
        });

        const mkRes = () => ({
            statusCode: 200,
            body: null,
            status(c) { this.statusCode = c; return this; },
            json(p) { this.body = p; return this; }
        });

        const resSet = mkRes();
        await adminController.updateSystemSettings({ body: { id: 3, setting_value: '25' } }, resSet);
        expect(resSet.statusCode).toBe(200);
        expect(resSet.body.success).toBe(true);

        const resLoc = mkRes();
        await adminController.updateRouterLocation({
            params: { id: '7' },
            body: { location_name: 'Mlimani City', location_city: 'Dar es Salaam', latitude: -6.774123, longitude: 39.218456 }
        }, resLoc);
        expect(resLoc.statusCode).toBe(200);
        expect(resLoc.body).toMatchObject({
            success: true,
            location: {
                router_id: 'HB-TEST',
                location_name: 'Mlimani City',
                latitude: -6.774123,
                longitude: 39.218456
            }
        });
    });

    test('mikrotik.getFullRouterStatus extracts device GPS / system note sensor coordinates', async () => {
        const mikrotikService = require('../utils/mikrotik');
        const mockConn = {
            write: jest.fn(async (cmd) => {
                if (cmd === '/system/identity/print') return [{ name: 'HB-RB3011' }];
                if (cmd === '/system/resource/print') return [{ version: '7.19', uptime: '1h', 'total-memory': '1048576', 'free-memory': '524288', 'cpu-load': '12', 'board-name': 'RB3011UiAS' }];
                if (cmd === '/ip/hotspot/active/print') return [];
                if (cmd === '/interface/print') return [{ disabled: 'false' }];
                if (cmd === '/system/gps/print') return [];
                if (cmd === '/system/note/print') return [{ note: 'HOTBANDO_LOC: -6.792354, 39.208328 | UDSM Block A' }];
                return [];
            })
        };
        const connSpy = jest.spyOn(mikrotikService, 'getRouterConnection').mockResolvedValueOnce(mockConn);
        db.execute.mockImplementation(async (sql) => {
            if (/FROM mikrotiks m/i.test(sql)) {
                return [[{ location_name: null, location_city: 'Dar es Salaam', resolved_lat: null, resolved_lng: null }]];
            }
            return [{ affectedRows: 1 }];
        });

        const probe = await mikrotikService.getFullRouterStatus('HB-RB3011');
        connSpy.mockRestore();
        expect(probe.success).toBe(true);
        expect(probe.status.location).toMatchObject({
            name: 'UDSM Block A',
            latitude: -6.792354,
            longitude: 39.208328,
            source: 'device_note'
        });
    });

    test('ad video time tracker displays clear ratio and reward buttons clear spinners promptly', () => {
        const dashSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend/src/views/hotspot/Dashboard.vue'), 'utf8');
        const adsSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend/src/views/hotspot/Ads.vue'), 'utf8');

        expect(dashSrc).toContain('data-testid="feed-watch-ratio"');
        expect(dashSrc).toContain('data-testid="feed-watch-progress-bar"');
        expect(dashSrc).toContain('feedWatchRatioPct');
        expect(dashSrc).toContain('feedRequiredSeconds');
        expect(dashSrc).toContain('feedClaimedIds');
        expect(dashSrc).toContain('data-testid="gallery-watch-ratio"');
        expect(dashSrc).toContain('galleryTargetSeconds');

        expect(adsSrc).toContain('data-testid="ads-watch-ratio"');
        expect(adsSrc).toContain('data-testid="ads-watch-progress-bar"');
        expect(adsSrc).toContain('requiredWatchSeconds');
        expect(adsSrc).toContain('watchRatioPct');

        // Confirm busy spinner clears immediately on complete-ad reply while reloads run in background
        expect(dashSrc).toContain('void Promise.allSettled([loadData({ background: true }), loadSocialFeed({ silent: true }), refreshConnectionStatus({ background: true })])');
        expect(adsSrc).toContain('void Promise.allSettled([fetchList({ keepMessage: true }), store.refreshUser()])');
    });

    test('completeAd responds within bounded inline router sync timeout when router tunnel stalls', async () => {
        const prevTimeout = process.env.ROUTER_INLINE_SYNC_TIMEOUT_MS;
        process.env.ROUTER_INLINE_SYNC_TIMEOUT_MS = '250';
        try {
            const mikrotikService = require('../utils/mikrotik');
            const hotspotController = require('../controllers/hotspotController');

            const neverSettlingSync = new Promise(() => {});
            const addSpy = jest.spyOn(mikrotikService, 'addUserToRouter').mockReturnValueOnce(neverSettlingSync);

            const mockConn = {
                beginTransaction: jest.fn(async () => {}),
                commit: jest.fn(async () => {}),
                rollback: jest.fn(async () => {}),
                release: jest.fn(),
                execute: jest.fn(async (sql) => {
                    if (/FROM users WHERE id = \? FOR UPDATE/i.test(sql)) {
                        return [[{ id: 12, free_bytes: 0, usage_until: null }]];
                    }
                    if (/COALESCE\(SUM\(data_earned\)/i.test(sql)) return [[{ total: 0 }]];
                    if (/COUNT\(\*\)/i.test(sql)) return [[{ count: 0 }]];
                    if (/FROM ad_views WHERE user_id/i.test(sql)) return [[]];
                    return [{ affectedRows: 1 }];
                })
            };
            db.getConnection.mockResolvedValueOnce(mockConn);
            db.execute.mockImplementation(async (sql) => {
                if (/daily_ad_limit/i.test(sql)) return [[{ setting_value: '8' }]];
                if (/min_ad_watch_percentage/i.test(sql)) return [[{ setting_value: '80' }]];
                if (/FROM ads WHERE id/i.test(sql)) {
                    return [[{ id: 9, title: 'Promo Ad', duration: 15, reward_bytes: 15 * 1024 * 1024 }]];
                }
                if (/FROM mikrotiks/i.test(sql)) return [[{ router_id: 'HB-TEST' }]];
                if (/COALESCE\(SUM\(data_earned\)/i.test(sql)) return [[{ total: 0 }]];
                if (/COUNT\(\*\)/i.test(sql)) return [[{ count: 0 }]];
                return [[]];
            });

            const req = {
                session: {
                    hotbando_user: { id: 12, name: 'Test', free_bytes: 0, mac_address: 'AA:BB:CC:DD:EE:FF', last_router_id: 'HB-TEST' },
                    ad_start: { ad_id: 9, started_at: Date.now() - 20000, token: 'tok-9' },
                    mikrotik: { mac: 'AA:BB:CC:DD:EE:FF', routerID: 'HB-TEST' }
                },
                body: { ad_id: 9, watched_duration: 15 },
                ip: '10.5.50.25',
                headers: { 'user-agent': 'jest' }
            };
            let reply = null;
            const res = {
                json(payload) { reply = payload; return this; },
                status() { return this; }
            };

            const t0 = Date.now();
            await hotspotController.completeAd(req, res);
            const elapsedMs = Date.now() - t0;
            addSpy.mockRestore();

            expect(reply).toMatchObject({
                success: true,
                addedMB: 15,
                routerConnected: false,
                pendingRouter: true
            });
            expect(elapsedMs).toBeLessThan(1200);
        } finally {
            if (prevTimeout === undefined) delete process.env.ROUTER_INLINE_SYNC_TIMEOUT_MS;
            else process.env.ROUTER_INLINE_SYNC_TIMEOUT_MS = prevTimeout;
        }
    });

    test('customer dashboard avoids heavy scroll blur passes, layout-thrashing animations, and sequential startup waterfalls', () => {
        const dashSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend/src/views/hotspot/Dashboard.vue'), 'utf8');
        const hotspotApiSrc = fs.readFileSync(path.join(__dirname, '..', 'routes/hotspotApi.js'), 'utf8');

        // Lightweight compositor rules & fast tab transitions
        expect(dashSrc).toContain('visibility: hidden;');
        expect(dashSrc).toContain('contain: layout style paint;');
        expect(dashSrc).toContain('.smooth-scroll');
        expect(dashSrc).toContain('transform: scaleY(0.32);');
        expect(dashSrc).not.toContain('filter: blur(56px);');
        expect(dashSrc).not.toContain('animation: ctaPulse');
        expect(dashSrc).toContain('background: #000;');
        expect(dashSrc).toContain('background: transparent;');

        // Feed scrolling pauses offscreen videos and defers non-adjacent preloading
        expect(dashSrc).toContain('onFeedScroll');
        expect(dashSrc).toContain('pauseFeedVideos');
        expect(dashSrc).toContain("adIdx <= activeFeedIndex + 1 ? 'metadata' : 'none'");

        // Parallel dashboard API queries and non-waterfall mount
        expect(hotspotApiSrc).toContain('balanceFreshness\n        ] = await Promise.all([');
        expect(dashSrc).toContain('void loadSocialFeed()\n  await loadData()');
    });

    test('admin Routers.vue shows RouterOS status spinner with timeout retry and /system routerboard print copy box; Users.vue renders 14-day growth graph', () => {
        const routersVue = fs.readFileSync(path.join(__dirname, '..', 'frontend/src/views/admin/Routers.vue'), 'utf8');
        const usersVue = fs.readFileSync(path.join(__dirname, '..', 'frontend/src/views/admin/Users.vue'), 'utf8');
        const businessJs = fs.readFileSync(path.join(__dirname, '..', 'routes/business.js'), 'utf8');

        expect(routersVue).toContain('data-testid="routerboard-print-copy-box"');
        expect(routersVue).toContain('/system routerboard print');
        expect(routersVue).toContain('data-testid="router-status-spinner"');
        expect(routersVue).toContain('detailWaitingRetry');
        expect(routersVue).toContain('data-testid="enrollment-provisioning-spinner"');

        expect(usersVue).toContain('data-testid="customer-growth-chart-card"');
        expect(usersVue).toContain('data-testid="customer-growth-canvas"');
        expect(usersVue).toContain('data-testid="customer-device-cell"');
        expect(usersVue).toContain('data-testid="customer-detail-devices"');
        expect(usersVue).toContain('User Growth (14 days)');
        expect(usersVue).toContain('build14DaySeries');
        expect(usersVue).not.toContain('v-if="stats.growth && stats.growth.length"');
        expect(businessJs).toContain('offset = 13; offset >= 0; offset -= 1');
        // Ensure MySQL 8 ONLY_FULL_GROUP_BY compatibility: SELECT and GROUP BY use identical DATE_FORMAT expression
        expect(businessJs).toContain("SELECT DATE_FORMAT(created_at, '%Y-%m-%d') as day, COUNT(*) as new_users");
        expect(businessJs).toContain("GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d') ORDER BY day");
    });

    test('/api/admin/business/customers/stats returns real metrics, live radius online count, and 14 zero-filled growth days', async () => {
        const express = require('express');
        const request = require('supertest');
        jest.resetModules();
        jest.doMock('../middleware/authMiddleware', () => ({
            adminAuth: (req, _res, next) => { req.admin = { id: 1, role: 'super_admin' }; next(); }
        }));
        const mockDb = {
            execute: jest.fn(async (sql) => {
                if (/COUNT\(\*\) as c FROM users WHERE role='customer'$/i.test(sql.trim())) return [[{ c: 5 }]];
                if (/is_active=1/i.test(sql)) return [[{ c: 5 }]];
                if (/is_active=0/i.test(sql)) return [[{ c: 0 }]];
                if (/DATE\(created_at\)=CURDATE\(\)/i.test(sql)) return [[{ c: 1 }]];
                if (/INTERVAL 7 DAY/i.test(sql)) return [[{ c: 3 }]];
                if (/INTERVAL 30 DAY/i.test(sql) && /created_at >=/i.test(sql)) return [[{ c: 5 }]];
                if (/clickpesa_transactions/i.test(sql)) return [[{ t: 0 }]];
                if (/SUM\(moneyspent\)/i.test(sql)) return [[{ t: 4000 }]];
                if (/AVG\(moneyspent\)/i.test(sql)) return [[{ avg: 2000 }]];
                if (/radius_active_sessions/i.test(sql)) return [[{ c: 2 }]];
                if (/mac_address IS NOT NULL/i.test(sql)) return [[{ c: 3 }]];
                if (/GROUP BY COALESCE\(NULLIF\(u\.package/i.test(sql)) {
                    return [[{ package_name: 'MASAA 24', count: 1, revenue: 3000 }]];
                }
                if (/DATE_FORMAT\(created_at, '%Y-%m-%d'\)/i.test(sql)) {
                    const todayIso = new Date().toISOString().slice(0, 10);
                    return [[{ day: todayIso, new_users: 1 }]];
                }
                return [[{ c: 1 }]];
            })
        };
        jest.doMock('../config/database', () => mockDb);

        const businessRouter = require('../routes/business');
        const app = express();
        app.use('/api/admin/business', businessRouter);
        const res = await request(app).get('/api/admin/business/customers/stats');

        expect(res.statusCode).toBe(200);
        expect(res.body).toMatchObject({
            success: true,
            total: 5,
            active: 5,
            totalRevenue: 4000,
            arpu: 2000,
            onlineNow: 2,
            devicesConnected: 3
        });
        expect(res.body.growth).toHaveLength(14);
    });
});
