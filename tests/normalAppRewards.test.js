const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');

const REPO_ROOT = path.resolve(__dirname, '..');

jest.mock('../config/database', () => ({
    execute: jest.fn(),
    getConnection: jest.fn()
}));
jest.mock('../controllers/socialAdsController', () => ({
    formatAdForSocialFeed: jest.fn((ad) => ({ id: ad.id, title: ad.title, reward_mb: 15 }))
}));
jest.mock('../utils/adPolicy', () => ({
    LIVE_AD_SQL: 'approved = 1 AND is_active = 1 AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())'
}));

const db = require('../config/database');
const appApi = require('../routes/appApi');

function createApp(session = {}) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.session = { ...session }; next(); });
    app.use('/api/app', appApi);
    return app;
}

const DEVICE_TOKEN = 'device-token-abcdef123456';

function mockExecute(sqlMatcher, rows = []) {
    db.execute.mockImplementation(async (sql) => {
        for (const [pattern, result] of sqlMatcher) {
            if (sql.includes(pattern)) return [[result]];
        }
        return [rows];
    });
}

describe('Normal (off-WiFi) HotBando App API', () => {
    let pendingInDb;
    beforeEach(() => {
        jest.clearAllMocks();
        pendingInDb = 1;
        db.execute.mockResolvedValue([[]]);
        db.getConnection.mockResolvedValue({
            beginTransaction: jest.fn(),
            commit: jest.fn(),
            rollback: jest.fn(),
            release: jest.fn(),
            execute: jest.fn(async (sql) => {
                if (sql.includes('SELECT id, reward_bytes')) {
                    return pendingInDb ? [[{ id: 1, reward_bytes: 15 * 1024 * 1024 }]] : [[]];
                }
                if (sql.includes('UPDATE app_reward_credits SET status')) pendingInDb = 0;
                if (sql.includes('SELECT free_bytes')) return [[{ free_bytes: 15 * 1024 * 1024 }]];
                return [{ affectedRows: 1 }];
            })
        });
    });

    test('feed and packages are available without HotBando WiFi identity', async () => {
        mockExecute([
            ['SELECT a.*, u.name AS sponsor_name', { id: 7, title: 'Offer A', reward_bytes: 15 * 1024 * 1024 }],
            ['SELECT c.id, c.ad_id', { id: 1, ad_id: 7, comment_text: 'Nice', author_name: 'Ana' }],
            ['FROM packages', { id: 1, name: 'MASAA 24', price: 1000, duration_hours: 24 }],
            ['FROM ads a', { id: 7, title: 'Offer A', reward_bytes: 15 * 1024 * 1024, cta_label: 'Visit' }]
        ]);
        const app = createApp({ onWifi: false, portalIdentityVerified: false });

        const feedRes = await request(app).get('/api/app/feed');
        expect(feedRes.status).toBe(200);
        expect(feedRes.body.success).toBe(true);
        expect(feedRes.body.ads).toHaveLength(1);
        expect(feedRes.body.ads[0].id).toBe(7);

        const pkgRes = await request(app).get('/api/app/packages');
        expect(pkgRes.status).toBe(200);
        expect(pkgRes.body.packages[0].name).toBe('MASAA 24');
        expect(pkgRes.body.offers[0].title).toBe('Offer A');
    });

    test('offer clicks off WiFi accumulate pending reward credits with a per-ad cooldown', async () => {
        let inserted = 0;
        db.execute.mockImplementation(async (sql) => {
            if (sql.includes('CREATE TABLE IF NOT EXISTS')) return [[]];
            if (sql.includes('SELECT id, reward_bytes, cta_tier')) {
                return [[{ id: 7, reward_bytes: 15 * 1024 * 1024, cta_tier: 'standard_green', golden_reward_bytes: 0 }]];
            }
            if (sql.includes('SELECT created_at FROM app_reward_credits')) {
                return [inserted ? [{ created_at: new Date().toISOString() }] : []];
            }
            if (sql.includes('SELECT COALESCE(SUM(reward_bytes), 0) AS used_today')) return [[{ used_today: 0 }]];
            if (sql.includes('INSERT INTO app_reward_credits')) { inserted++; return [{ affectedRows: 1 }]; }
            if (sql.includes('COALESCE(SUM(CASE WHEN status')) return [[{ pending_bytes: inserted * 15 * 1024 * 1024, total_bytes: inserted * 15 * 1024 * 1024, redeemed_bytes: 0 }]];
            if (sql.includes('SELECT id, ad_id, credit_type')) return [[]];
            return [{ affectedRows: 1 }];
        });
        const app = createApp({ onWifi: false });

        const first = await request(app).post('/api/app/feed/7/click').send({ device_token: DEVICE_TOKEN });
        expect(first.status).toBe(200);
        expect(first.body).toMatchObject({ success: true, credited_mb: 15, pending_mb: 15 });

        const repeat = await request(app).post('/api/app/feed/7/click').send({ device_token: DEVICE_TOKEN });
        expect(repeat.status).toBe(400);
        expect(repeat.body.cooldown).toBe(true);
        expect(inserted).toBe(1);
    });

    test('pending credits cannot be redeemed off WiFi and convert once when verified on HotBando WiFi', async () => {
        db.execute.mockImplementation(async (sql) => {
            if (sql.includes('CREATE TABLE IF NOT EXISTS')) return [[]];
            if (sql.includes('COALESCE(SUM(CASE WHEN status')) return [[{ pending_bytes: 20 * 1024 * 1024, total_bytes: 20 * 1024 * 1024, redeemed_bytes: 0 }]];
            if (sql.includes('SELECT id, ad_id, credit_type')) return [[]];
            return [[]];
        });
        const session = { onWifi: false, portalIdentityVerified: false, hotbando_user: { id: 42, name: 'Asha' } };
        const offWifi = createApp(session);
        const blocked = await request(offWifi).post('/api/app/rewards/redeem').send({});
        expect(blocked.status).toBe(403);
        expect(blocked.body.success).toBe(false);

        const onWifi = createApp({ ...session, onWifi: true, portalIdentityVerified: true });
        const ok = await request(onWifi).post('/api/app/rewards/redeem').send({});
        expect(ok.status).toBe(200);
        expect(ok.body.success).toBe(true);
        expect(ok.body.redeemed_mb).toBe(15);
        expect(db.getConnection).toHaveBeenCalledTimes(1);

        const again = await request(onWifi).post('/api/app/rewards/redeem').send({});
        expect(again.status).toBe(200);
        expect(again.body.already_empty).toBe(true);
        expect(db.getConnection).toHaveBeenCalledTimes(2);
    });
});

describe('Installable normal app wiring', () => {
    test('landing page promotes app install and /app route is not gated to WiFi', () => {
        const home = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/views/website/Home.vue'), 'utf8');
        expect(home).toContain('AppInstallCard');
        expect(home).toContain('triggerAppInstall');
        expect(home).toContain('Install HotBando App');
        expect(home).toContain('Normal Mode');

        const layout = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/views/website/components/SiteLayout.vue'), 'utf8');
        expect(layout).toContain('triggerAppInstall');
        expect(layout).toContain('Install HotBando App');

        const routerSrc = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/router/index.js'), 'utf8');
        expect(routerSrc).toContain("path: '/app'");
        expect(routerSrc).toContain("name: 'app-normal'");

        const normalApp = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/views/app/NormalApp.vue'), 'utf8');
        expect(normalApp).toContain('hb_app_cache_feed');
        expect(normalApp).toContain('offline');
        expect(normalApp).toContain('༺ HOTBANDO 🔥🔥🔥 2G༻⫷⫸');
        expect(normalApp).toContain('༺ HOTBANDO 🔥🔥🔥 5G༻⫷⫸');
    });
});
