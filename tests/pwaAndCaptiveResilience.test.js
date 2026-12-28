const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');

const REPO_ROOT = path.resolve(__dirname, '..');

describe('PWA Dashboard shortcut & Service Worker configuration', () => {
    const frontendManifestPath = path.join(REPO_ROOT, 'frontend/public/manifest.json');
    const publicManifestPath = path.join(REPO_ROOT, 'public/manifest.json');
    const frontendSwPath = path.join(REPO_ROOT, 'frontend/public/sw.js');
    const publicSwPath = path.join(REPO_ROOT, 'public/sw.js');

    test('frontend and public manifest.json stay in sync and launch the installable normal app with full WiFi shortcuts', () => {
        const frontendManifest = JSON.parse(fs.readFileSync(frontendManifestPath, 'utf8'));
        const publicManifest = JSON.parse(fs.readFileSync(publicManifestPath, 'utf8'));

        expect(frontendManifest).toEqual(publicManifest);
        expect(frontendManifest.id).toBe('/hotspot/dashboard');
        expect(frontendManifest.start_url).toBe('/hotspot/dashboard');
        expect(frontendManifest.scope).toBe('/');
        expect(frontendManifest.display).toBe('standalone');

        const shortcutUrls = (frontendManifest.shortcuts || []).map((s) => s.url);
        expect(shortcutUrls).toEqual(
            expect.arrayContaining(['/hotspot/dashboard', '/hotspot/dashboard?tab=feed', '/hotspot/subscribe', '/hotspot/ads'])
        );

        for (const icon of frontendManifest.icons || []) {
            const rel = icon.src.replace(/^\/+/, '');
            expect(fs.existsSync(path.join(REPO_ROOT, 'frontend/public', rel))).toBe(true);
            expect(fs.existsSync(path.join(REPO_ROOT, 'public', rel))).toBe(true);
        }
    });

    test('frontend and public sw.js stay in sync, bypass captive/API/cross-origin fetches, and open dashboard on click', () => {
        const frontendSw = fs.readFileSync(frontendSwPath, 'utf8');
        const publicSw = fs.readFileSync(publicSwPath, 'utf8');

        expect(frontendSw).toBe(publicSw);
        expect(frontendSw).toContain('/api/');
        expect(frontendSw).toContain('/captive/');
        expect(frontendSw).toContain('/generate_204');
        expect(frontendSw).toContain('/ncsi.txt');
        expect(frontendSw).toContain('/hotspotdetect.html');
        expect(frontendSw).toContain('url.origin !== self.location.origin');
        expect(frontendSw).toContain('/hotspot/dashboard');
        expect(frontendSw).toContain('/app');
    });

    test('InstallApp.vue avoids nagging WebView auto-popups and uses HTTPS app URLs instead of plain HTTP', () => {
        const source = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/components/InstallApp.vue'), 'utf8');
        expect(source).toContain('isEmbeddedWebView');
        expect(source).toContain('showPopup && canInstall && !isEmbeddedWebView');
        expect(source).toContain('/app');
        expect(source).not.toContain("'http://10.5.50.1'");
    });

    test('router guard rebounds on missing Wi-Fi params before bouncing away from dashboard', () => {
        const routerSrc = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/router/index.js'), 'utf8');
        expect(routerSrc).toContain('hotspot.tryGatewayRebound()');
    });

    test('hotspot dashboard load, refresh and polling only read status and never call connect', () => {
        const source = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/views/hotspot/Dashboard.vue'), 'utf8');
        const onMounted = source.match(/onMounted\(async \(\) => \{[\s\S]*?\n\}\)/)?.[0] || '';
        const visibilityHandler = source.match(/function handleVisibilityChange\(\) \{[\s\S]*?\n\}/)?.[0] || '';
        const pollTimer = source.match(/pollTimer = setInterval\(\(\) => \{[\s\S]*?\n  \}, 45000\)/)?.[0] || '';

        expect(onMounted).toContain('loadData()');
        expect(visibilityHandler).toContain('loadData({ background: true })');
        expect(pollTimer).toContain('loadData({ background: true })');

        for (const block of [onMounted, visibilityHandler, pollTimer]) {
            expect(block).not.toMatch(/hotspotPost|toggleConnection|connect\(/);
        }
    });

    test('installed PWA renders /hotspot/dashboard immediately without black-to-white blank flash or session stall', () => {
        const indexHtml = fs.readFileSync(path.join(REPO_ROOT, 'frontend/index.html'), 'utf8');
        const themeSrc = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/stores/theme.js'), 'utf8');
        const routerSrc = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/router/index.js'), 'utf8');
        const layoutSrc = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/layouts/HotspotLayout.vue'), 'utf8');
        const dashSrc = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/views/hotspot/Dashboard.vue'), 'utf8');
        const swSrc = fs.readFileSync(path.join(REPO_ROOT, 'frontend/public/sw.js'), 'utf8');

        // Frame 1 uses dark canvas matching manifest (#0a0a0f) and only shows app boot splash in app/standalone mode
        expect(indexHtml).toContain('data-theme="dark"');
        expect(indexHtml).toContain('class="hb-boot-shell"');
        expect(indexHtml).toContain('hb-app-boot');
        expect(indexHtml).toContain('<script src="/vendor/js/tailwind.js"></script>');
        expect(indexHtml).not.toContain('leaflet.js');
        expect(indexHtml).not.toContain('chart.umd.min.js');
        expect(themeSrc).toContain("return queryMode() || readStoredMode() || 'dark'");

        // Service worker serves cached navigation shell fast, always returns network response from putIfOk, and bypasses video ranges
        expect(swSrc).toMatch(/CACHE = 'hotbando-app-v\d+'/);
        expect(swSrc).toContain('/uploads/');
        expect(swSrc).toContain("headers.has('range')");
        expect(swSrc).toContain('return response;');
        expect(swSrc).toContain('const STATIC_PATTERN = /\\.(?:js|css|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|eot)$/i;');
        expect(swSrc).toContain('/hot-bando-logo.png');
        expect(swSrc).toContain('/api/app/soko/products');
        expect(swSrc).toContain('event.waitUntil(networkFetch)');

        // /hotspot/dashboard never stalls or redirects away on PWA startup, exposes login/signup on Account UI, and keeps social feed working off-WiFi
        expect(routerSrc).toContain("if (to.name === 'hotspot-dashboard' && !hotspot.initialized && !hasCaptiveParams)");
        expect(routerSrc).toContain('ensurePortalVendorAssets');
        expect(layoutSrc).toContain('!store.initialized && !isFullscreenAuth');
        expect(layoutSrc).toContain("route.name !== 'hotspot-dashboard' && authRoutes.includes(route.name)");
        expect(layoutSrc).toContain('v-if="isPublic"');
        expect(dashSrc).not.toMatch(/onMounted\(async \(\) => \{[\s\S]{0,200}router\.replace\('\/hotspot\/login'\)/);
        expect(dashSrc).toContain("apiGet('/app/feed')");
        expect(dashSrc).toContain("apiGet('/app/soko/products')");
        expect(dashSrc).toContain('playActiveFeedVideo');
        expect(dashSrc).toContain('onFeedVideoCanPlay');
        expect(dashSrc).toContain('toggleFeedMute');
        const themeCss = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/styles/theme.css'), 'utf8');
        expect(themeCss).toContain('.hb-theme-toggle');
        expect(themeCss).toContain('.hb-theme-toggle__thumb');
        expect(dashSrc).toContain('hb-panel-bg');
        expect(dashSrc).toContain('hb-video-stage');
        expect(dashSrc).toContain('data-testid="social-online-pill"');
        expect(dashSrc).toContain('data-testid="settings-login-btn"');
        expect(dashSrc).toContain('data-testid="settings-signup-btn"');
        expect(dashSrc).toContain("apiPost(`/app/feed/${ad.id}/like`");
        expect(dashSrc).toContain("apiPost(`/app/feed/${activeCommentAd.value.id}/comments`");

        const loginSrc = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/views/hotspot/Login.vue'), 'utf8');
        const signupSrc = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/views/hotspot/Signup.vue'), 'utf8');
        const storeSrc = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/stores/hotspot.js'), 'utf8');
        const appApiSrc = fs.readFileSync(path.join(REPO_ROOT, 'routes/appApi.js'), 'utf8');
        expect(loginSrc).not.toContain('Unganisha kwenye HotBando WiFi');
        expect(signupSrc).not.toContain('Unganisha kwenye HotBando WiFi');
        expect(loginSrc).toContain('handleLogin');
        expect(signupSrc).toContain('handleRegister');
        expect(storeSrc).toContain("hotspotGet('/session', { params: ctx, timeout: 4500 })");
        expect(appApiSrc).toContain("router.get('/soko/products'");

        // Off-WiFi hides Packages & Lifetime UI while keeping Videos & Soko Marketplace browsable and requiring Login/Signup to buy
        expect(dashSrc).toContain('v-if="store.onWifi" id="tab-packages"');
        expect(dashSrc).toContain('<div id="tab-soko"');
        expect(dashSrc).toContain('data-testid="soko-auth-required-box"');
        expect(dashSrc).toContain('data-testid="soko-login-btn"');
        expect(dashSrc).toContain('data-testid="soko-signup-btn"');
        expect(dashSrc).toContain('data-testid="settings-lifetime-card"');
        expect(dashSrc).toContain('v-if="store.onWifi && store.isLoggedIn" data-testid="settings-lifetime-card"');
        expect(dashSrc).toContain('data-testid="wifi-auth-required-box"');
        expect(dashSrc).toContain('data-testid="wifi-connect-login-btn"');
        expect(dashSrc).toContain('data-testid="wifi-connect-signup-btn"');
        expect(dashSrc).toContain('const adRewardsEnabled = computed');
        expect(dashSrc).toContain('if (adRewardsEnabled.value)');
        expect(dashSrc).toContain('data-testid="normal-social-cta-btn"');
    });

    test('Express gzipMiddleware compresses large vendor/JS/CSS responses and sets immutable static cache headers', async () => {
        const { gzipMiddleware, staticCacheHeaders } = require('../utils/responseCompression');
        const testApp = express();
        testApp.use(gzipMiddleware);
        testApp.use(express.static(path.join(REPO_ROOT, 'public'), {
            index: false,
            setHeaders: staticCacheHeaders
        }));

        const res = await request(testApp)
            .get('/vendor/js/tailwind.js')
            .set('Accept-Encoding', 'gzip');

        expect(res.status).toBe(200);
        expect(res.headers['content-encoding']).toBe('gzip');
        expect(res.headers['cache-control']).toBe('public, max-age=604800');
        expect(res.text.length).toBeGreaterThan(100000);

        // Simulate express-session triggering writeHead before res.end on res.sendFile
        const sessionApp = express();
        sessionApp.use(gzipMiddleware);
        sessionApp.use((_req, r, next) => {
            const prevEnd = r.end.bind(r);
            r.end = function sessionEndShim(...args) {
                if (!r.headersSent) {
                    r.setHeader('Set-Cookie', 'hotbando.sid.v2=test; Path=/');
                    r.writeHead(r.statusCode || 200);
                }
                return prevEnd(...args);
            };
            next();
        });
        sessionApp.get('/', (_req, r) => {
            r.sendFile(path.join(REPO_ROOT, 'frontend/index.html'));
        });

        const htmlRes = await request(sessionApp)
            .get('/')
            .set('Accept-Encoding', 'gzip');

        expect(htmlRes.status).toBe(200);
        expect(htmlRes.headers['content-encoding']).toBe('gzip');
        expect(htmlRes.text).toContain('<!DOCTYPE html>');

        const emptyApp = express();
        emptyApp.use(gzipMiddleware);
        emptyApp.get('/empty', (_req, r) => r.type('text/plain').send(''));
        const emptyRes = await request(emptyApp).get('/empty').set('Accept-Encoding', 'gzip');
        expect(emptyRes.status).toBe(200);
        expect(emptyRes.headers['content-encoding']).toBeUndefined();
    });
});

describe('Captive portal session resilience & RouterOS connection retry', () => {
    beforeEach(() => {
        jest.resetModules();
    });

    test('/api/hotspot/session verifies NAT hotspot IP fallback cleanly and avoids portalRedirectHint loop on unavailable router', async () => {
        const mockResolveClientMAC = jest.fn()
            .mockResolvedValueOnce(null)               // call 1a: WAN NAT IP has no LAN lease
            .mockResolvedValueOnce('4E:7E:8C:EA:3C:FB') // call 1b: queryHotspotIp fallback succeeds
            .mockResolvedValueOnce(null)               // call 2a: transient null
            .mockResolvedValueOnce(null);              // call 2b: transient null -> identityStatus unavailable

        jest.doMock('../config/database', () => ({
            execute: jest.fn(async (_sql, params) => [[{
                router_id: params?.[0],
                router_name: 'MikroTik',
                status: 'online',
                is_active: 1,
                ssid: 'HotBando',
                latitude: null,
                longitude: null,
                location: 'Dar'
            }]])
        }));
        jest.doMock('../utils/mikrotik', () => ({
            resolveClientMAC: mockResolveClientMAC,
            resolveClientHostAliases: jest.fn(async () => ['10.5.50.104'])
        }));
        jest.doMock('../utils/portalRouterIdentity', () => ({
            collectRouterCandidates: jest.fn(({ query }) => (query?.router_id ? [query.router_id] : [])),
            assessPortalRouter: jest.fn(() => ({ onWifi: true })),
            isRouterObservedPublicIp: jest.fn(() => true),
            findRouterByObservedPublicIp: jest.fn(() => 'HB-RB2011')
        }));
        jest.doMock('../services/paymentFulfillment', () => ({ fulfillOrder: jest.fn() }));
        jest.doMock('../middleware/security', () => ({ authRateLimit: (_req, _res, next) => next() }));
        jest.doMock('../controllers/hotspotController', () => ({
            helpers: {
                getRealClientMAC: (req) => req.query.mac || null,
                getRealSSID: () => 'HotBando',
                formatRemainingTime: () => ''
            },
            loginUser: (_req, _res) => {},
            register: (_req, _res) => {},
            connect: (_req, _res) => {},
            disconnect: (_req, _res) => {},
            voucher: (_req, _res) => {},
            getAd: (_req, _res) => {},
            getAdsList: (_req, _res) => {},
            completeAd: (_req, _res) => {},
            getDeviceStatus: (_req, _res) => {}
        }));

        const hotspotApi = require('../routes/hotspotApi');
        const app = express();
        app.set('trust proxy', 1);
        app.use((req, _res, next) => { req.session = {}; next(); });
        app.use('/api/hotspot', hotspotApi);

        const okRes = await request(app)
            .get('/api/hotspot/session?router_id=HB-RB2011&mac=4E:7E:8C:EA:3C:FB&ip=10.5.50.104')
            .set('x-forwarded-for', '197.186.17.220');

        expect(okRes.status).toBe(200);
        expect(okRes.body).toMatchObject({
            onWifi: true,
            mac: '4E:7E:8C:EA:3C:FB',
            identityStatus: 'verified',
            portalRedirectHint: null
        });
        expect(mockResolveClientMAC).toHaveBeenCalledTimes(2);
        expect(mockResolveClientMAC).toHaveBeenNthCalledWith(1, 'HB-RB2011', '197.186.17.220');
        expect(mockResolveClientMAC).toHaveBeenNthCalledWith(2, 'HB-RB2011', '10.5.50.104');

        const unavailableRes = await request(app)
            .get('/api/hotspot/session?router_id=HB-RB2011&mac=4E:7E:8C:EA:3C:FB&ip=10.5.50.104')
            .set('x-forwarded-for', '197.186.17.220');

        expect(unavailableRes.status).toBe(200);
        expect(unavailableRes.body).toMatchObject({
            onWifi: false,
            identityStatus: 'unavailable',
            portalRedirectHint: null
        });
    });

    test('MikrotikService.getRouterConnection retries once on transient connect-timeout over WireGuard', async () => {
        jest.dontMock('../utils/mikrotik');
        jest.dontMock('node-routeros');
        jest.dontMock('../config/database');
        let attempts = 0;
        const mockClose = jest.fn();
        jest.doMock('node-routeros', () => ({
            RouterOSAPI: jest.fn().mockImplementation(() => ({
                connected: true,
                close: mockClose,
                on: jest.fn(),
                write: jest.fn(async () => []),
                connect: jest.fn(async () => {
                    attempts += 1;
                    if (attempts === 1) {
                        throw new Error('connect-timeout');
                    }
                    return true;
                })
            }))
        }));
        jest.doMock('../config/database', () => ({
            execute: jest.fn(async (sql) => {
                if (sql.includes('SELECT status, setup_status')) {
                    return [[{ status: 'online', setup_status: 'configured' }]];
                }
                if (sql.includes('SELECT * FROM mikrotiks')) {
                    return [[{
                        id: 1,
                        router_id: 'HB-RB2011',
                        router_name: 'MikroTik',
                        host: '10.60.0.2',
                        user: 'hotbando-api',
                        password: 'secret-password',
                        port: 8728,
                        status: 'online',
                        setup_status: 'configured'
                    }]];
                }
                return [{ affectedRows: 1 }];
            })
        }));

        const mik = require('../utils/mikrotik');
        const conn = await mik.getRouterConnection('HB-RB2011');
        expect(conn).toBeTruthy();
        expect(attempts).toBe(2);
        expect(mockClose).toHaveBeenCalledTimes(1);
    });

    test('RouterOS provisioning avoids .local mDNS captive redirects and adds DoH/DoT fast-fallback for PC & tablet compatibility', () => {
        jest.dontMock('../utils/routerProvision');
        const prevKey = process.env.WG_SERVER_PUBLIC_KEY;
        const serverPub = Buffer.alloc(32, 1).toString('base64');
        process.env.WG_SERVER_PUBLIC_KEY = serverPub;
        let script = '';
        try {
            const routerProvision = require('../utils/routerProvision');
            script = routerProvision.generateProvisionScript({
                router: { router_name: 'MikroTik', model: 'RB2011UiAS-2HnD', ssid: 'HotBando WiFi' },
                routerID: 'HB-RB2011-PCTAB',
                assignedIp: '10.60.0.4',
                credentials: { heartbeatToken: 'h'.repeat(43), pollToken: 'p'.repeat(43) },
                wireguard: {
                    routerPublicKey: Buffer.alloc(32, 12).toString('base64'),
                    routerPrivateKey: Buffer.alloc(32, 13).toString('base64'),
                    serverPublicKey: serverPub,
                    presharedKey: ''
                }
            });
        } finally {
            if (prevKey === undefined) delete process.env.WG_SERVER_PUBLIC_KEY;
            else process.env.WG_SERVER_PUBLIC_KEY = prevKey;
        }
        expect(script).toContain('dns-name=""');
        expect(script).not.toContain('hotspot.hotbando.local');
        expect(script).toContain('use-application-dns.net');
        expect(script).toContain('type=NXDOMAIN');
        expect(script).toContain('HotBando DoT fast-fallback');
        expect(script).toContain('dst-port=853');

        const rsc = fs.readFileSync(path.join(REPO_ROOT, 'public/mikrotik-captive-portal-fix.rsc'), 'utf8');
        expect(rsc).not.toContain('hotspot.hotbando.local');
        expect(rsc).toContain('dns-name=""');
    });

    test('portalRouterIdentity persists observed router public IPs across Redis restarts and portal UI handles string hints & retries', async () => {
        jest.resetModules();
        jest.dontMock('../utils/portalRouterIdentity');
        const redisHash = new Map();
        const mockRedis = {
            hset: jest.fn(async (_k, field, val) => {
                redisHash.set(field, val);
                return 1;
            }),
            hget: jest.fn(async (_k, field) => redisHash.get(field) || null),
            hgetall: jest.fn(async () => Object.fromEntries(redisHash.entries()))
        };
        jest.doMock('../config/redis', () => ({
            isRedisReady: () => true,
            getRedisClient: () => mockRedis
        }));

        const portalIdentityA = require('../utils/portalRouterIdentity');
        portalIdentityA.recordRouterObservedPublicIp('HB-TEST-R1', '197.186.7.122');
        await new Promise((r) => setTimeout(r, 10));
        expect(mockRedis.hset).toHaveBeenCalledWith('hb:router_observed_public_ips', 'HB-TEST-R1', expect.stringContaining('197.186.7.122'));

        // Simulate app restart with empty in-memory map
        portalIdentityA.clearObservedRouterPublicIps();
        expect(portalIdentityA.isRouterObservedPublicIp('HB-TEST-R1', '197.186.7.122')).toBe(false);
        await expect(portalIdentityA.isRouterObservedPublicIpAsync('HB-TEST-R1', '197.186.7.122')).resolves.toBe(true);
        await expect(portalIdentityA.findRouterByObservedPublicIpAsync('197.186.7.122')).resolves.toBe('HB-TEST-R1');

        const indexVue = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/views/hotspot/Index.vue'), 'utf8');
        expect(indexVue).not.toContain('v-if="store.portalRedirectHint?.url"');
        expect(indexVue).toContain(':href="store.portalRedirectHint?.url || store.portalRedirectHint"');

        const layoutVue = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/layouts/HotspotLayout.vue'), 'utf8');
        expect(layoutVue).toContain('MAX_UNAVAILABLE_RETRIES');
        expect(layoutVue).toContain('scheduleUnavailableRetry');
    });

    test('PWA SW never breaks video range/media streaming, auto-updates on resume, and Dashboard handles video load/retry', () => {
        const frontendSw = fs.readFileSync(path.join(REPO_ROOT, 'frontend/public/sw.js'), 'utf8');
        const rootSw = fs.readFileSync(path.join(REPO_ROOT, 'public/sw.js'), 'utf8');
        expect(frontendSw).toBe(rootSw);
        expect(frontendSw).toContain('if (response && response.ok && response.status === 200');
        expect(frontendSw).toContain('return response;');
        expect(frontendSw).toContain("event.request.destination === 'video'");
        expect(frontendSw).toContain('/\\.(?:mp4|webm|mov|m4v|m3u8|ts|mp3|ogg|wav)$/i');
        expect(frontendSw).toContain("'/uploads/'");

        const indexHtml = fs.readFileSync(path.join(REPO_ROOT, 'frontend/index.html'), 'utf8');
        expect(indexHtml).toContain("addEventListener('controllerchange'");
        expect(indexHtml).toContain("addEventListener('visibilitychange'");
        expect(indexHtml).toContain('reg.update()');

        const dashboardVue = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/views/hotspot/Dashboard.vue'), 'utf8');
        expect(dashboardVue).toContain("adIdx === activeFeedIndex ? 'auto'");
        expect(dashboardVue).toContain('retryFeedVideo');
        expect(dashboardVue).toContain('feed-video-retry');
        expect(dashboardVue).toContain('el.defaultMuted = false');
        expect(dashboardVue).toContain('el.load()');
    });

    test('Investor intelligence data mining API, printable admin dossier, default ad sound, logout confirm, upload rings, and WiFi handoff', async () => {
        const adminController = require('../controllers/adminController');
        const db = require('../config/database');
        db.execute.mockImplementation(async (sql) => {
            if (/AS repeat_buyers/i.test(sql)) return [[{ repeat_buyers: 9 }]];
            if (/AS all_buyers/i.test(sql)) return [[{ all_buyers: 20 }]];
            if (/FROM users WHERE role = 'customer'/i.test(sql) && /total_customers/i.test(sql)) {
                return [[{ total_customers: 40, new_customers_period: 12, active_customers: 24, paid_active: 15, free_ad_active: 9 }]];
            }
            if (/FROM device_mac_accounts/i.test(sql)) return [[{ verified_devices: 55 }]];
            if (/FROM payments/i.test(sql) && /settled_amount/i.test(sql)) return [[{ tx_count: 18, unique_payers: 14, settled_amount: 45000 }]];
            if (/FROM clickpesa_transactions/i.test(sql)) return [[{ tx_count: 2, unique_payers: 2, settled_amount: 6000 }]];
            if (/FROM vouchers/i.test(sql)) return [[{ redeemed_count: 10, unique_redeemers: 8, settled_amount: 15000 }]];
            if (/FROM ads/i.test(sql) && /ad_spend/i.test(sql)) return [[{ campaign_count: 4, ad_spend: 120000 }]];
            if (/gmv_amount/i.test(sql) && /FROM soko_orders/i.test(sql)) return [[{ orders_count: 5, unique_buyers: 4, gmv_amount: 85000, bonus_mb_granted: 250 }]];
            if (/FROM ad_views av/i.test(sql)) return [[{ total_views: 300, unique_viewers: 38, completed_views: 240, unique_completers: 35, avg_watch_seconds: 14, bytes_distributed: 524288000 }]];
            if (/FROM ad_cta_events/i.test(sql)) return [[{ cta_clicks: 42, unique_clickers: 26, cta_bytes_granted: 52428800, cta_minutes_granted: 120 }]];
            if (/FROM radius_usage_sessions/i.test(sql) && /total_sessions/i.test(sql)) return [[{ total_sessions: 90, unique_radius_macs: 52, total_octets: 2147483648 }]];
            if (/FROM mikrotiks WHERE is_active = 1/i.test(sql)) return [[{ total_routers: 2, online_routers: 2, reported_active_users: 19 }]];
            if (/FROM ads a/i.test(sql) && /period_views/i.test(sql)) {
                return [[{ id: 1, title: 'Drink Fresh', sponsor_name: 'Azam', cta_tier: 'golden_orange', cta_type: 'buy', media_type: 'video', period_views: 180, completed_views: 150, avg_watch_sec: 14.2, likes_count: 45, comments_count: 8, shares_count: 6, cta_clicks_count: 25, bytes_rewarded: 300000000, ad_spend: 80000 }]];
            }
            if (/FROM soko_products p/i.test(sql)) {
                return [[{ id: 1, name: 'Router Charger', category: 'electronics', price: 15000, stock_qty: 20, units_sold: 4, gross_revenue: 60000, bonus_mb: 50, bonus_minutes: 30, is_active: 1 }]];
            }
            if (/FROM mikrotiks m/i.test(sql)) {
                return [[{ router_id: 'HB-R1', router_name: 'RB3011', model: 'RB3011UiAS', location_name: 'Kariakoo', status: 'online', setup_status: 'configured', cpu_load: 12, memory_usage: 30, active_users: 15, radius_sessions: 70, radius_bytes: 1610612736, last_heartbeat_at: new Date().toISOString() }]];
            }
            return [[]];
        });

        const testApp = express();
        testApp.get('/api/admin/investor-intelligence', (req, res) => adminController.getInvestorIntelligence(req, res));
        const res = await request(testApp).get('/api/admin/investor-intelligence?days=30');
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.revenueStreams.grandTotal).toBe(271000);
        expect(res.body.overview.verifiedDevices).toBe(55);
        expect(res.body.overview.repeatRatePct).toBe(45);
        expect(res.body.unitEconomics.adCompletionRatePct).toBe(80);
        expect(res.body.funnel.length).toBe(7);
        expect(res.body.adMatrix.length).toBe(1);
        expect(res.body.sokoMatrix.length).toBe(1);
        expect(res.body.routerProof.length).toBe(1);

        const dashVue = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/views/hotspot/Dashboard.vue'), 'utf8');
        expect(dashVue).not.toContain('Edit Partnership Application');
        expect(dashVue).toContain('data-testid="logout-confirm-modal"');
        expect(dashVue).toContain('data-testid="logout-confirm-btn"');
        expect(dashVue).toContain('playVideoPreferSound(galleryVideoEl.value');

        const partnerHtml = fs.readFileSync(path.join(REPO_ROOT, 'views/partner-workspace.html'), 'utf8');
        expect(partnerHtml).toContain('hb-up-ring');
        expect(partnerHtml).toContain('hb-up-check');
        expect(partnerHtml).toContain('id="adSaveProgress"');
        expect(partnerHtml).toContain('id="btnAcctLogout"');
        expect(partnerHtml).toContain('id="avSoundBtn"');
        expect(partnerHtml).toContain('vid.muted = false');

        const hotspotStore = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/stores/hotspot.js'), 'utf8');
        expect(hotspotStore).toContain('hydrateAuthResponse');
        expect(hotspotStore).toContain('hb_captive_ctx');

        const investorVue = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/components/InvestorIntelligencePanel.vue'), 'utf8');
        expect(investorVue).toContain('print-investor-report-btn');
        expect(investorVue).toContain('export-investor-csv-btn');
    });

    test('commentsSheet matches next_highbrid UX, admin ad upload uses chunking without 15s timeout, supports Watch+Click MB rewards, and prunes removed demo videos immediately', () => {
        const dashVue = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/views/hotspot/Dashboard.vue'), 'utf8');
        expect(dashVue).toContain('groupedAdComments');
        expect(dashVue).toContain('openInlineReply');
        expect(dashVue).toContain('toggleCommentReplies');
        expect(dashVue).toContain('reply-comment');
        expect(dashVue).toContain('ad.cta_reward_mb || ad.reward_mb');

        const campaignsVue = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/views/admin/Campaigns.vue'), 'utf8');
        expect(campaignsVue).toContain('/admin/business/uploads/chunk');
        expect(campaignsVue).toContain('timeout: 300000');
        expect(campaignsVue).toContain('data-testid="ad-watch-reward-mb"');
        expect(campaignsVue).toContain('data-testid="ad-click-reward-mb"');
        expect(campaignsVue).toContain('showRemovedAds');

        const businessJs = fs.readFileSync(path.join(REPO_ROOT, 'routes/business.js'), 'utf8');
        expect(businessJs).toContain("router.post('/uploads/chunk'");
        expect(businessJs).toContain('removeAdMedia');

        const appApiJs = fs.readFileSync(path.join(REPO_ROOT, 'routes/appApi.js'), 'utf8');
        expect(appApiJs).toContain("'no-store, private'");
        expect(appApiJs).not.toContain("'public, max-age=30'");

        const { MAX_AD_SECONDS, normalizeAdCta } = jest.requireActual('../utils/adPolicy');
        expect(MAX_AD_SECONDS).toBeGreaterThanOrEqual(300);
        const greenCustom = normalizeAdCta({ cta_tier: 'standard_green', cta_type: 'whatsapp', cta_target: '0712345678', cta_reward_mb: 35 });
        expect(greenCustom.cta_tier).toBe('standard_green');
        expect(greenCustom.golden_reward_bytes).toBe(35 * 1024 * 1024);
    });
});
