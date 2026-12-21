'use strict';

const express = require('express');
const request = require('supertest');
const fs = require('fs');
const path = require('path');

jest.mock('../config/database', () => ({
    execute: jest.fn(),
    getConnection: jest.fn()
}));
jest.mock('../middleware/security', () => ({
    authRateLimit: (_req, _res, next) => next()
}));
jest.mock('../middleware/authMiddleware', () => ({
    adminAuth: (req, _res, next) => { req.user = { id: 1, role: 'admin' }; next(); },
    sponsorAuth: (_req, _res, next) => next(),
    customerAuth: (_req, _res, next) => next()
}));

const db = require('../config/database');
const mikrotikService = require('../utils/mikrotik');
const { buildAdRecommendationWindow, normalizeAdCta } = require('../utils/adPolicy');
const hotspotApi = require('../routes/hotspotApi');
const businessRouter = require('../routes/business');

function makeHotspotApp(sessionObj = {}) {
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
    app.use('/api/admin/business', businessRouter);
    return app;
}

describe('Social Scroll Ads (500MB / 20min), Green vs Golden Orange CTAs, Soko DB & Install Gate', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'log').mockImplementation(() => {});
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        jest.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test('buildAdRecommendationWindow packs ads up to 500MB and activates 20-minute cooldown once capped', () => {
        const MB = 1024 * 1024;
        const ads = [
            { id: 1, reward_bytes: 200 * MB, cta_tier: 'standard_green', golden_reward_bytes: 0 },
            { id: 2, reward_bytes: 250 * MB, cta_tier: 'golden_orange', golden_reward_bytes: 50 * MB },
            { id: 3, reward_bytes: 150 * MB, cta_tier: 'standard_green', golden_reward_bytes: 0 }
        ];

        const wave1 = buildAdRecommendationWindow({ ads, windowViews: [], windowCtaEvents: [] });
        expect(wave1.recommendationWindow.capMB).toBe(500);
        expect(wave1.recommendationWindow.cooldownActive).toBe(false);
        expect(wave1.recommendedAds.map(a => a.id)).toEqual([1, 2]);
        expect(wave1.recommendationWindow.recommendedTotalMB).toBeLessThanOrEqual(500);

        const nowMs = Date.now();
        const capped = buildAdRecommendationWindow({
            ads,
            windowViews: [{ ad_id: 1, data_earned: 500 * MB, created_at: new Date(nowMs - 5 * 60 * 1000).toISOString() }],
            windowCtaEvents: [],
            nowMs
        });
        expect(capped.recommendedAds).toEqual([]);
        expect(capped.recommendationWindow.cooldownActive).toBe(true);
        expect(capped.recommendationWindow.cooldownSeconds).toBeGreaterThan(800);
        expect(capped.recommendationWindow.cooldownSeconds).toBeLessThanOrEqual(1200);
    });

    test('normalizeAdCta classifies phone/whatsapp/social/website as standard_green and buy/order/apply/install_app as golden_orange', () => {
        expect(normalizeAdCta({ cta_type: 'whatsapp', cta_target: '0712345678' }).cta_tier).toBe('standard_green');
        expect(normalizeAdCta({ cta_type: 'website', cta_target: 'https://example.com' }).cta_tier).toBe('standard_green');

        const golden = normalizeAdCta({ cta_type: 'buy', cta_target: 'https://shop.tz', golden_reward_mb: 75, golden_reward_minutes: 45 });
        expect(golden.cta_tier).toBe('golden_orange');
        expect(golden.golden_reward_bytes).toBe(75 * 1024 * 1024);
        expect(golden.golden_reward_minutes).toBe(45);
    });

    test('POST /social-feed/:adId/like and /comments persist interactions in DB', async () => {
        db.execute.mockImplementation(async (sql) => {
            if (/FROM ads WHERE id = \?/i.test(sql)) return [[{ id: 12, title: 'Pepsi Max' }]];
            if (/FROM ad_likes WHERE ad_id = \? AND user_id = \?/i.test(sql)) return [[]];
            if (/SELECT COUNT\(\*\) AS total FROM ad_likes/i.test(sql)) return [[{ total: 4 }]];
            if (/INSERT INTO ad_comments/i.test(sql)) return [{ insertId: 88 }];
            if (/SELECT COUNT\(\*\) AS total FROM ad_comments/i.test(sql)) return [[{ total: 2 }]];
            return [[]];
        });

        const app = makeHotspotApp({
            portalIdentityVerified: true,
            portalClientIP: '41.59.10.20',
            onWifi: true,
            routerID: 'HB-RB2011',
            mac: '4E:7E:8C:EA:3C:FB',
            hotbando_user: { id: 15, name: 'Amina Juma' }
        });

        const likeRes = await request(app)
            .post('/api/hotspot/social-feed/12/like')
            .set('x-forwarded-for', '41.59.10.20');
        expect(likeRes.status).toBe(200);
        expect(likeRes.body).toEqual({ success: true, adId: 12, liked: true, likesCount: 4 });

        const commentRes = await request(app)
            .post('/api/hotspot/social-feed/12/comments')
            .set('x-forwarded-for', '41.59.10.20')
            .send({ comment_text: 'Tangazo zuri sana!' });
        expect(commentRes.status).toBe(200);
        expect(commentRes.body.success).toBe(true);
        expect(commentRes.body.commentsCount).toBe(2);
        expect(commentRes.body.comment).toMatchObject({ id: 88, author: 'Amina Juma', text: 'Tangazo zuri sana!' });
    });

    test('POST /social-feed/:adId/cta grants Golden MB + internet time on golden_orange CTA and pushes to RouterOS', async () => {
        const MB = 1024 * 1024;
        const txConn = {
            beginTransaction: jest.fn(async () => {}),
            commit: jest.fn(async () => {}),
            rollback: jest.fn(async () => {}),
            release: jest.fn(),
            execute: jest.fn(async (sql) => {
                if (/SELECT id, free_bytes, usage_until FROM users/i.test(sql)) {
                    return [[{ id: 15, free_bytes: 0, usage_until: null }]];
                }
                if (/SELECT usage_start, usage_until/i.test(sql)) {
                    return [[{ usage_start: null, usage_until: null, paid_bytes_remaining: 0, paid_data_limit_bytes: 0 }]];
                }
                return [[]];
            })
        };
        db.getConnection.mockResolvedValueOnce(txConn);
        db.execute.mockImplementation(async (sql) => {
            if (/SELECT \* FROM ads WHERE id = \?/i.test(sql)) {
                return [[{
                    id: 21, title: 'NMB App', reward_bytes: 15 * MB,
                    cta_tier: 'golden_orange', cta_type: 'install_app', cta_label: 'Install NMB App',
                    cta_target: 'https://play.google.com/store', golden_reward_bytes: 60 * MB, golden_reward_minutes: 30
                }]];
            }
            if (/SELECT router_id FROM mikrotiks/i.test(sql)) return [[{ router_id: 'HB-RB2011' }]];
            return [[]];
        });

        const addSpy = jest.spyOn(mikrotikService, 'addUserToRouter').mockResolvedValueOnce(true);

        const session = {
            portalIdentityVerified: true,
            portalClientIP: '41.59.10.20',
            onWifi: true,
            routerID: 'HB-RB2011',
            mac: '4E:7E:8C:EA:3C:FB',
            hotbando_user: { id: 15, name: 'Amina', free_bytes: 0, usage_until: null }
        };

        const res = await request(makeHotspotApp(session))
            .post('/api/hotspot/social-feed/21/cta')
            .set('x-forwarded-for', '41.59.10.20');

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            success: true,
            ctaTier: 'golden_orange',
            ctaType: 'install_app',
            grantedMB: 60,
            grantedMinutes: 30,
            routerConnected: true
        });
        expect(addSpy).toHaveBeenCalledWith('4E:7E:8C:EA:3C:FB', 'HB-RB2011', expect.any(Number), 0);
        expect(txConn.execute.mock.calls.some(([sql]) => /INSERT INTO ad_cta_events/i.test(sql))).toBe(true);
    });

    test('POST /api/hotspot/soko/order persists order, decrements stock, and grants commodity MB + internet time', async () => {
        const txConn = {
            beginTransaction: jest.fn(async () => {}),
            commit: jest.fn(async () => {}),
            rollback: jest.fn(async () => {}),
            release: jest.fn(),
            execute: jest.fn(async (sql) => {
                if (/FROM soko_products WHERE id = \?/i.test(sql)) {
                    return [[{ id: 3, name: 'HotBando Router 4G', price: 85000, stock_qty: 5, bonus_mb: 150, bonus_minutes: 120 }]];
                }
                if (/INSERT INTO soko_orders/i.test(sql)) return [{ insertId: 44 }];
                if (/SELECT id, free_bytes, usage_until FROM users/i.test(sql)) {
                    return [[{ id: 15, free_bytes: 0, usage_until: null }]];
                }
                if (/SELECT usage_start, usage_until/i.test(sql)) {
                    return [[{ usage_start: null, usage_until: null, paid_bytes_remaining: 0, paid_data_limit_bytes: 0 }]];
                }
                return [[]];
            })
        };
        db.getConnection.mockResolvedValueOnce(txConn);
        db.execute.mockImplementation(async (sql) => {
            if (/SELECT router_id FROM mikrotiks/i.test(sql)) return [[{ router_id: 'HB-RB2011' }]];
            return [[]];
        });
        jest.spyOn(mikrotikService, 'addUserToRouter').mockResolvedValueOnce(true);

        const res = await request(makeHotspotApp({
            portalIdentityVerified: true,
            portalClientIP: '41.59.10.20',
            onWifi: true,
            routerID: 'HB-RB2011',
            mac: '4E:7E:8C:EA:3C:FB',
            hotbando_user: { id: 15, name: 'Amina', phone_number: '0712345678', free_bytes: 0 }
        }))
            .post('/api/hotspot/soko/order')
            .set('x-forwarded-for', '41.59.10.20')
            .send({ items: [{ product_id: 3, quantity: 2 }] });

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            success: true,
            orderId: 44,
            totalAmount: 170000,
            bonusMbGranted: 300,
            bonusMinutesGranted: 240,
            routerConnected: true
        });
        expect(txConn.execute.mock.calls.some(([sql]) => /INSERT INTO soko_order_items/i.test(sql))).toBe(true);
    });

    test('GET /api/admin/business/social-analytics returns real DB top liked ads & top bought Soko commodities', async () => {
        db.execute
            .mockResolvedValueOnce([[{ id: 1, title: 'Vodacom 5G', likes_count: 92, comments_count: 14, cta_clicks_count: 33 }]])
            .mockResolvedValueOnce([[{ cta_tier: 'golden_orange', total_clicks: 33, total_bytes: 104857600, total_minutes: 990 }]])
            .mockResolvedValueOnce([[{ id: 3, name: 'HotBando Router 4G', units_sold: 19, gross_revenue: 1615000 }]])
            .mockResolvedValueOnce([[{ id: 5, comment_text: 'Ofa nzuri!', ad_title: 'Vodacom 5G', customer_name: 'Musa' }]])
            .mockResolvedValueOnce([[]])
            .mockResolvedValueOnce([[]]);

        const res = await request(makeHotspotApp({})).get('/api/admin/business/social-analytics');
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.topLikedAds[0].likes_count).toBe(92);
        expect(res.body.topCommodities[0].units_sold).toBe(19);
        expect(res.body.recentComments[0].comment_text).toBe('Ofa nzuri!');
    });

    test('Dashboard.vue and MandatoryInstallGate.vue terminate demo data and enforce mandatory app installation', () => {
        const dashSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'views', 'hotspot', 'Dashboard.vue'), 'utf8');
        const gateSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'components', 'MandatoryInstallGate.vue'), 'utf8');

        expect(gateSrc).toContain('mandatory-install-gate');
        expect(gateSrc).toContain('beforeinstallprompt');
        expect(gateSrc).toContain('getInstalledRelatedApps');
        expect(gateSrc).not.toContain('Baadaye');

        expect(dashSrc).toContain('<MandatoryInstallGate />');
        expect(dashSrc).toContain('/social-feed');
        expect(dashSrc).toContain('/soko/products');
        expect(dashSrc).toContain('golden_orange');
        expect(dashSrc).toContain('standard_green');
        expect(dashSrc).toContain('ad-cooldown-card');
        expect(dashSrc).toContain('hb-btn-shake');
        expect(dashSrc).toContain('see available ads');
        expect(dashSrc).toContain('tumia-vocha-card');
        expect(dashSrc).toContain('border-b-[#22c55e]');
        expect(dashSrc).toContain('#FF7A30');
        expect(dashSrc.indexOf('tumia-vocha-card')).toBeGreaterThan(dashSrc.indexOf('v-for="pkg in packages"'));
        expect(dashSrc).toContain('isFeedAdWatched(ad) && ad.cta_tier === \'standard_green\'');
        expect(dashSrc).toContain('Ads Watched Today');
        expect(dashSrc).toContain('ads-grid-view');
        expect(dashSrc).toContain('ads-list-view');
        expect(dashSrc).toContain('More from this account');
        expect(dashSrc).toContain('feed-desc-toggle');
        expect(dashSrc).toContain('.... Read more');
        expect(dashSrc).toContain('Show less');
        expect(dashSrc).toContain('feed-right-actions');
        expect(dashSrc).toContain('bottom-[228px]');
        const feedScrollerSection = dashSrc.slice(dashSrc.indexOf('class="feed-scroller"'), dashSrc.indexOf('id="tab-packages"'));
        expect(feedScrollerSection).not.toContain('openAdsGallery');
        expect(feedScrollerSection).not.toContain('>Ads<');
        expect(dashSrc).not.toContain('@hotbando.dar');
        expect(dashSrc).not.toContain('@kunda.vibes');
        expect(dashSrc).not.toContain('@bongo.stream');
        expect(dashSrc).not.toContain('Sunset Wireless Earbuds');
    });

    test('Quick landing ads (/quick-ads/:adId/start & /complete) identify customer by phone and credit MB without login', async () => {
        const MB = 1024 * 1024;
        const txConn = {
            beginTransaction: jest.fn(async () => {}),
            commit: jest.fn(async () => {}),
            rollback: jest.fn(async () => {}),
            release: jest.fn(),
            execute: jest.fn(async (sql) => {
                if (/SELECT id, free_bytes, usage_until FROM users/i.test(sql)) {
                    return [[{ id: 303, free_bytes: 0, usage_until: null }]];
                }
                if (/COALESCE\(SUM\(data_earned\)/i.test(sql)) return [[{ total: 0 }]];
                return [[]];
            })
        };
        db.getConnection.mockResolvedValueOnce(txConn);
        db.execute.mockImplementation(async (sql) => {
            if (/SELECT router_id FROM mikrotiks/i.test(sql)) return [[{ router_id: 'HB-RB2011' }]];
            if (/SELECT \* FROM users WHERE phone_number IN/i.test(sql)) {
                return [[{ id: 303, name: 'Mteja 9001', phone_number: '0712009001', role: 'customer', verification_code: 'QUICK', is_active: 1 }]];
            }
            if (/SELECT \* FROM ads WHERE id = \?/i.test(sql)) {
                return [[{ id: 5, title: 'Quick Promo', duration: 10, reward_bytes: 20 * MB }]];
            }
            return [[]];
        });
        jest.spyOn(mikrotikService, 'addUserToRouter').mockResolvedValueOnce(true);

        const session = {
            portalIdentityVerified: true,
            portalClientIP: '41.59.10.20',
            onWifi: true,
            routerID: 'HB-RB2011',
            mac: '4E:7E:8C:EA:3C:FB'
        };
        const app = makeHotspotApp(session);

        const startRes = await request(app)
            .post('/api/hotspot/quick-ads/5/start')
            .set('x-forwarded-for', '41.59.10.20')
            .send({ phone_number: '0712009001' });
        expect(startRes.status).toBe(200);
        expect(startRes.body).toMatchObject({ success: true, phone: '0712009001', reward_mb: 20 });

        session.quick_ad_start.started_at = Date.now() - 12000;
        const completeRes = await request(app)
            .post('/api/hotspot/quick-ads/5/complete')
            .set('x-forwarded-for', '41.59.10.20')
            .send({ watched_duration: 10 });
        expect(completeRes.status).toBe(200);
        expect(completeRes.body).toMatchObject({ success: true, addedMB: 20, phone: '0712009001', routerConnected: true });
        expect(session.hotbando_user).toBeUndefined();
    });

    test('Settings Install App button, <500MB wave Watched-already ads gallery, and max-3 accounts per MAC limit', async () => {
        const { checkDeviceAccountLimit } = require('../utils/deviceAccountLimit');
        const MB = 1024 * 1024;

        // 1. Wave recommendation with includeWatchedInWave keeps watched ads marked watched_already without double earning
        const ads = [
            { id: 10, reward_bytes: 200 * MB, cta_tier: 'standard_green', golden_reward_bytes: 0 },
            { id: 11, reward_bytes: 200 * MB, cta_tier: 'standard_green', golden_reward_bytes: 0 },
            { id: 12, reward_bytes: 200 * MB, cta_tier: 'standard_green', golden_reward_bytes: 0 }
        ];
        const wave = buildAdRecommendationWindow({
            ads,
            windowViews: [{ ad_id: 10, data_earned: 200 * MB, created_at: new Date().toISOString() }],
            windowCtaEvents: [],
            includeWatchedInWave: true
        });
        expect(wave.waveAds.map(a => ({ id: a.id, watched: a.watched_already }))).toEqual([
            { id: 11, watched: false },
            { id: 10, watched: true }
        ]);
        expect(wave.recommendationWindow.recommendedTotalMB).toBeLessThan(500);

        const allDone = buildAdRecommendationWindow({
            ads: [ads[0]],
            windowViews: [{ ad_id: 10, data_earned: 200 * MB, created_at: new Date().toISOString() }],
            windowCtaEvents: [],
            includeWatchedInWave: true
        });
        expect(allDone.recommendationWindow.preparingMessage).toContain('We are preparing some new ads for you on the way');

        // 2. Device MAC limit rejects 4th distinct phone/account while allowing existing 3
        const macDb = {
            execute: jest.fn(async () => [[
                { user_id: 1, phone_number: '0711111111' },
                { user_id: 2, phone_number: '0722222222' },
                { user_id: 3, phone_number: '0733333333' }
            ]])
        };
        const existingAllowed = await checkDeviceAccountLimit(macDb, {
            mac: 'D6:90:AF:3A:D8:CF',
            phoneNumber: '0722222222'
        });
        expect(existingAllowed.allowed).toBe(true);

        const fourthBlocked = await checkDeviceAccountLimit(macDb, {
            mac: 'D6:90:AF:3A:D8:CF',
            phoneNumber: '0744444444'
        });
        expect(fourthBlocked.allowed).toBe(false);
        expect(fourthBlocked.message).toMatch(/Too many accounts for this device/i);

        // 3. Frontend Settings Install App button + Watched-already gallery UI
        const dashSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend/src/views/hotspot/Dashboard.vue'), 'utf8');
        const gateSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend/src/components/MandatoryInstallGate.vue'), 'utf8');
        expect(dashSrc).toContain('settings-install-app-btn');
        expect(dashSrc).toContain('Install App');
        expect(dashSrc).toContain('Watched already');
        expect(dashSrc).toContain('ads-preparing-banner');
        expect(dashSrc).toContain('We are preparing some new ads for you on the way, wait for a few minutes');
        expect(dashSrc).toContain('hb-open-install-prompt');
        expect(gateSrc).toContain('hb-open-install-prompt');
        expect(gateSrc).toContain('close-install-modal-btn');
        expect(dashSrc).toContain('cooldown-earned-data-box');
        expect(dashSrc).toContain('cooldown-connect-free-btn');
        expect(dashSrc).toContain('Tumia Free Data Yako Sasa');
    });

    test('Customer with earned free_bytes can connect and use free internet during the 20-minute ad cooldown', async () => {
        const hotspotController = require('../controllers/hotspotController');
        const req = {
            ip: '41.59.10.20',
            headers: {},
            body: {},
            session: {
                hotbando_user: { id: 77, name: 'Mteja Free', free_bytes: 30 * 1024 * 1024, usage_until: null },
                portalIdentityVerified: true,
                portalClientIP: '41.59.10.20',
                onWifi: true,
                routerID: 'HB-RB2011',
                mac: '4E:7E:8C:EA:3C:FB'
            }
        };
        const res = {
            statusCode: 200,
            body: null,
            status(code) { this.statusCode = code; return this; },
            json(payload) { this.body = payload; return this; }
        };

        db.execute.mockImplementation(async (sql) => {
            if (/SELECT router_id FROM mikrotiks WHERE router_id = \?/i.test(sql)) return [[{ router_id: 'HB-RB2011' }]];
            if (/SELECT \* FROM users WHERE id = \?/i.test(sql)) {
                return [[{ id: 77, name: 'Mteja Free', free_bytes: 30 * 1024 * 1024, usage_until: null }]];
            }
            return [[]];
        });
        jest.spyOn(mikrotikService, 'addUserToRouter').mockResolvedValueOnce(true);

        await hotspotController.connect(req, res);
        expect(res.body).toMatchObject({
            success: true,
            type: 'free',
            bytes: 30 * 1024 * 1024,
            routerConnected: true
        });
    });

    test('Captive-portal to Chrome/app single-use session handoff avoids duplicate login prompt', async () => {
        const webviewSession = {
            hotbando_user: { id: 88, name: 'Handoff Mteja', phone_number: '0712888888' },
            routerID: 'HB-RB3011',
            mac: '4E:7E:8C:EA:3C:FB',
            hotspotClientIP: '10.5.50.120',
            portalIdentityVerified: true,
            portalClientIP: '197.186.7.122'
        };
        const webviewApp = makeHotspotApp(webviewSession);

        const issueRes = await request(webviewApp)
            .post('/api/hotspot/session-handoff')
            .set('x-forwarded-for', '197.186.7.122');
        expect(issueRes.status).toBe(200);
        expect(issueRes.body.success).toBe(true);
        const handoffToken = issueRes.body.handoffToken;
        expect(typeof handoffToken).toBe('string');
        expect(handoffToken.length).toBeGreaterThanOrEqual(32);

        // Chrome / installed app starts with an empty session cookie jar
        const chromeSession = {};
        const chromeApp = makeHotspotApp(chromeSession);
        db.execute.mockImplementation(async (sql) => {
            if (/FROM users WHERE id = \?/i.test(sql)) {
                return [[{ id: 88, name: 'Handoff Mteja', phone_number: '0712888888', role: 'customer', is_active: 1 }]];
            }
            if (/FROM mikrotiks m/i.test(sql)) {
                return [[{ id: 5, router_id: 'HB-RB3011', router_name: 'MikroTik', status: 'online', ssid: 'HotBando-Free-WiFi', location: 'Dar' }]];
            }
            return [[]];
        });
        jest.spyOn(mikrotikService, 'resolveClientMAC')
            .mockResolvedValueOnce('4E:7E:8C:EA:3C:FB');

        const consumeRes = await request(chromeApp)
            .get(`/api/hotspot/session?handoff=${encodeURIComponent(handoffToken)}`)
            .set('x-forwarded-for', '197.186.7.122');
        expect(consumeRes.status).toBe(200);
        expect(consumeRes.body).toMatchObject({
            onWifi: true,
            routerID: 'HB-RB3011',
            mac: '4E:7E:8C:EA:3C:FB',
            identityStatus: 'verified',
            user: { id: 88, name: 'Handoff Mteja', phone_number: '0712888888' }
        });

        // Second use of the same handoff token must fail (single-use)
        const replaySession = {};
        const replayApp = makeHotspotApp(replaySession);
        const replayRes = await request(replayApp)
            .get(`/api/hotspot/session?handoff=${encodeURIComponent(handoffToken)}`)
            .set('x-forwarded-for', '197.186.7.122');
        expect(replayRes.status).toBe(200);
        expect(replayRes.body.user).toBeNull();
        expect(replayRes.body.onWifi).toBe(false);

        const gateSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend/src/components/MandatoryInstallGate.vue'), 'utf8');
        const routerSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend/src/router/index.js'), 'utf8');
        expect(gateSrc).toContain('/session-handoff');
        expect(routerSrc).toContain('stripHandoffFromQuery');
        const dashSrc2 = fs.readFileSync(path.join(__dirname, '..', 'frontend/src/views/hotspot/Dashboard.vue'), 'utf8');
        expect(dashSrc2).toContain('action-screen-spinner');
        expect(dashSrc2).toContain('voucherBusy || logoutBusy');
        expect(dashSrc2).toContain('tumia-vocha-submit-btn');
        expect(dashSrc2).toContain('settings-logout-btn');
    });
});
