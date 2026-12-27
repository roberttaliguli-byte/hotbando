const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');

const REPO_ROOT = path.resolve(__dirname, '..');

function makeMockApp(mockDb, initialSession = {}) {
    jest.resetModules();
    const mockClickPesa = {
        initiateUSSDPush: jest.fn(async ({ orderReference }) => ({
            status: 'PROCESSING',
            channel: 'USSD',
            id: `CP_${orderReference}`
        })),
        queryPaymentStatus: jest.fn(async () => ({
            status: 'SUCCESS',
            collectedAmount: 48000,
            currency: 'TZS',
            paymentReference: 'CP-REF-1'
        }))
    };

    jest.doMock('../config/database', () => mockDb);
    jest.doMock('../utils/clickpesa', () => mockClickPesa);
    jest.doMock('../middleware/security', () => ({ rateLimit: () => (_req, _res, next) => next() }));

    const session = {
        ...initialSession,
        regenerate(cb) { cb(null); },
        save(cb) { cb(null); }
    };

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
        req.session = session;
        next();
    });
    app.use('/api/partner-workspace', require('../routes/partnerWorkspace'));
    return { app, mockClickPesa, session };
}

describe('Embedded HotBando Partner Workspace & Customer Auth Flow', () => {
    afterEach(() => {
        jest.resetModules();
        jest.clearAllMocks();
    });

    test('Login.vue, Signup.vue, Dashboard.vue, and standalone views/partner-workspace.html wire Partnership & Content Management faithfully without demo fakes', () => {
        const loginVue = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/views/hotspot/Login.vue'), 'utf8');
        const signupVue = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/views/hotspot/Signup.vue'), 'utf8');
        const dashboardVue = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/views/hotspot/Dashboard.vue'), 'utf8');
        const partnerHtml = fs.readFileSync(path.join(REPO_ROOT, 'views/partner-workspace.html'), 'utf8');
        const refHtml = fs.readFileSync(path.join(REPO_ROOT, 'UI_UX-DESIGN/partnership_UIUX_SYSTEM_REFERENCE/DOC-20261227-WA0009.html'), 'utf8');
        const routerJs = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/router/index.js'), 'utf8');
        const appsVue = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/views/admin/Applications.vue'), 'utf8');
        const swJs = fs.readFileSync(path.join(REPO_ROOT, 'frontend/public/sw.js'), 'utf8');

        expect(loginVue).toContain('Sign in for Partnership');
        expect(loginVue).toContain('to="/partner/login"');
        expect(signupVue).toContain('Sign up for Partnership');
        expect(signupVue).toContain('to="/partner/signup"');

        expect(dashboardVue).toContain('Apply for Partnership');
        expect(dashboardVue).toContain('Content Management');
        expect(dashboardVue).toContain('Sign in for Partnership');
        expect(dashboardVue).toContain('Sign up for Partnership');
        expect(dashboardVue).toContain("router.push('/partner')");

        expect(routerJs).toContain("path: '/partner'");
        expect(routerJs).toContain("to.path === '/partner'");
        expect(swJs).toContain("'/partner'");

        const indexJs = fs.readFileSync(path.join(REPO_ROOT, 'index.js'), 'utf8');
        expect(indexJs).toContain("app.get(['/partner', '/partner/login', '/partner/signup', '/partner/apply'], servePartnerWorkspace)");

        // Exact reference <head> + <style> from DOC-20261227-WA0009.html must be preserved byte-for-byte
        const refCss = refHtml.match(/<style>([\s\S]*?)<\/style>/)[1];
        const prodCss = partnerHtml.match(/<style>([\s\S]*?)<\/style>/)[1];
        expect(prodCss).toBe(refCss);

        expect(partnerHtml).toContain('HotBando <span>Partner</span>');
        expect(partnerHtml).toContain('id="adStepper"');
        expect(partnerHtml).toContain('id="prodStepper"');
        expect(partnerHtml).toContain('id="modalAdView"');
        expect(partnerHtml).toContain('id="npImg"');
        expect(partnerHtml).toContain('/partner-workspace/register-or-apply');
        expect(partnerHtml).toContain('/partner-workspace/analytics');
        expect(partnerHtml).toContain('/partner-workspace/uploads/chunk');
        expect(partnerHtml).not.toContain('Simulated demo data');
        expect(partnerHtml).not.toContain('Figures are simulated');
        expect(partnerHtml).not.toContain('hb_partner_v2');
        expect(partnerHtml).not.toContain('tailwind.js');
        expect(partnerHtml).not.toContain('Poppins');

        expect(appsVue).toContain('/business/partner-applications');
    });

    test('Logged-in customer can apply for partnership without losing customer session and create ads/products', async () => {
        const calls = [];
        const mockConn = {
            beginTransaction: jest.fn(async () => {}),
            commit: jest.fn(async () => {}),
            rollback: jest.fn(async () => {}),
            release: jest.fn(),
            execute: jest.fn(async (sql, params) => {
                calls.push({ sql, params });
                if (sql.includes('UPDATE users SET company_name')) return [{ affectedRows: 1 }];
                if (sql.includes('SELECT id, account_code, status FROM partner_profiles')) return [[]];
                if (sql.includes('INSERT INTO partner_profiles')) return [{ insertId: 7 }];
                return [{ affectedRows: 1 }];
            })
        };
        const mockDb = {
            getConnection: jest.fn(async () => mockConn),
            execute: jest.fn(async (sql, params) => {
                if (sql.includes('SELECT * FROM partner_profiles WHERE user_id')) {
                    return [[{
                        id: 7,
                        user_id: 42,
                        account_code: 'HB99AA22',
                        business_name: 'Sunrise Coffee',
                        partnership_type: 'merchant',
                        business_category: 'food',
                        contact_person: 'Amina Ally',
                        phone: '0712345678',
                        email: 'amina@sunrise.co.tz',
                        city: 'Dar es Salaam',
                        website: 'https://sunrise.co.tz',
                        promotion_note: 'Fresh roasted coffee',
                        status: 'pending',
                        enrolled_at: '2026-12-27T18:00:00Z'
                    }]];
                }
                if (sql.includes('INSERT INTO ads')) return [{ insertId: 55 }];
                if (sql.includes('FROM ads a LEFT JOIN soko_products p')) {
                    return [[{
                        id: 55,
                        title: 'Morning Coffee Offer',
                        description: 'Order fresh coffee & get bonus WiFi',
                        image_url: '',
                        video_url: '',
                        duration: 15,
                        price_shilling: 48000,
                        sponsor_id: 42,
                        approved: 0,
                        is_active: 0,
                        schedule_start: '2026-12-27T19:00:00Z',
                        expires_at: '2026-12-28T19:00:00Z',
                        schedule_hours: 24,
                        payment_status: 'draft',
                        ctas_json: JSON.stringify([{ label: 'Order Now', url: 'https://sunrise.co.tz' }]),
                        product_id: null,
                        views_count: 0,
                        cta_clicks_count: 0,
                        likes_count: 0,
                        comments_count: 0,
                        created_at: '2026-12-27T18:05:00Z',
                        updated_at: '2026-12-27T18:05:00Z'
                    }]];
                }
                return [{ affectedRows: 1 }];
            })
        };

        const { app, session } = makeMockApp(mockDb, {
            hotbando_user: { id: 42, name: 'Amina Ally', role: 'customer', phone_number: '0712345678' }
        });

        const applyRes = await request(app)
            .post('/api/partner-workspace/register-or-apply')
            .send({
                name: 'Sunrise Coffee',
                type: 'merchant',
                category: 'food',
                contact: 'Amina Ally',
                phone: '0712345678',
                email: 'amina@sunrise.co.tz',
                city: 'Dar es Salaam',
                website: 'https://sunrise.co.tz',
                note: 'Fresh roasted coffee'
            });

        expect(applyRes.status).toBe(200);
        expect(applyRes.body.success).toBe(true);
        expect(applyRes.body.partner.accountId).toBe('HB99AA22');
        expect(applyRes.body.partner.appStatus).toBe('pending');
        expect(session.hotbando_user.id).toBe(42);
        expect(session.hotbando_user.company_name).toBe('Sunrise Coffee');

        const adRes = await request(app)
            .post('/api/partner-workspace/ads')
            .send({
                title: 'Morning Coffee Offer',
                body: 'Order fresh coffee & get bonus WiFi',
                ctas: JSON.stringify([{ label: 'Order Now', url: 'https://sunrise.co.tz' }]),
                start: '2026-12-27T19:00:00Z',
                end: '2026-12-28T19:00:00Z',
                intent: 'draft'
            });

        expect(adRes.status).toBe(200);
        expect(adRes.body.success).toBe(true);
        expect(adRes.body.ad.charge).toBe(48000);
        expect(adRes.body.ad.hours).toBe(24);
        expect(adRes.body.ad.status).toBe('draft');
    });

    test('ClickPesa ad publish payment initiates USSD push and webhook/fulfillment activates approved partner ad', async () => {
        const execCalls = [];
        const mockDb = {
            execute: jest.fn(async (sql, params) => {
                execCalls.push({ sql, params });
                if (sql.includes('SELECT * FROM ads WHERE id = ? AND sponsor_id')) {
                    return [[{
                        id: 55,
                        title: 'Morning Coffee Offer',
                        price_shilling: 48000,
                        schedule_hours: 24,
                        sponsor_id: 42,
                        payment_status: 'unpaid',
                        paid_at: null
                    }]];
                }
                if (sql.includes('SELECT * FROM partner_profiles WHERE user_id')) {
                    return [[{ id: 7, user_id: 42, account_code: 'HB99AA22', business_name: 'Sunrise Coffee', partnership_type: 'merchant', business_category: 'food', contact_person: 'Amina', phone: '0712345678', email: 'a@b.co', status: 'approved' }]];
                }
                return [{ affectedRows: 1 }];
            })
        };

        const { app, mockClickPesa } = makeMockApp(mockDb, {
            sponsor_user: { id: 42, name: 'Amina', role: 'sponsor' }
        });

        const payRes = await request(app)
            .post('/api/partner-workspace/ads/55/pay')
            .send({ method: 'mpesa', phone: '0712345678' });

        expect(payRes.status).toBe(200);
        expect(payRes.body.success).toBe(true);
        expect(payRes.body.paid).toBe(false);
        expect(payRes.body.orderReference).toMatch(/^PA/);
        expect(mockClickPesa.initiateUSSDPush).toHaveBeenCalledWith(expect.objectContaining({
            amount: 48000,
            phoneNumber: '255712345678'
        }));

        // Verify paymentFulfillment handles partner_ad_publish cleanly inside a transaction
        jest.resetModules();
        const connQueries = [];
        const fulfillmentConn = {
            beginTransaction: jest.fn(async () => {}),
            commit: jest.fn(async () => {}),
            rollback: jest.fn(async () => {}),
            release: jest.fn(),
            execute: jest.fn(async (sql, params) => {
                connQueries.push({ sql, params });
                if (sql.includes('SELECT * FROM clickpesa_transactions WHERE order_reference')) {
                    return [[{ id: 9, order_reference: payRes.body.orderReference, purpose: 'partner_ad_publish', user_id: 42, amount: 48000, currency: 'TZS', processed: 0, extra_data: JSON.stringify({ ad_id: 55, method: 'mpesa' }) }]];
                }
                if (sql.includes('SELECT id, schedule_start, expires_at, sponsor_id FROM ads')) {
                    return [[{ id: 55, schedule_start: new Date(Date.now() - 60000).toISOString(), expires_at: new Date(Date.now() + 86400000).toISOString(), sponsor_id: 42 }]];
                }
                if (sql.includes('SELECT status FROM partner_profiles')) {
                    return [[{ status: 'approved' }]];
                }
                if (sql.includes('SELECT role FROM users')) {
                    return [[{ role: 'sponsor' }]];
                }
                return [{ affectedRows: 1 }];
            })
        };
        jest.doMock('../config/database', () => ({ getConnection: jest.fn(async () => fulfillmentConn) }));
        jest.doMock('../services/routerSplit', () => ({ recordRouterSplit: jest.fn(async () => ({ recorded: false })) }));
        const { fulfillOrder } = require('../services/paymentFulfillment');
        const fulRes = await fulfillOrder(payRes.body.orderReference, { amount: 48000, currency: 'TZS', providerRef: 'CP-REF-1' });
        expect(fulRes.message).toContain('Malipo ya tangazo');
        const adUpdate = connQueries.find(q => q.sql.includes("UPDATE ads") && q.sql.includes("payment_status = 'paid'"));
        expect(adUpdate).toBeTruthy();
        expect(adUpdate.params).toContain(1); // approved = 1 and is_active = 1
    });

    test('GET /api/partner-workspace/analytics computes real metrics from ad_views, ad_cta_events, and soko_order_items', async () => {
        const nowIso = new Date().toISOString();
        const mockDb = {
            execute: jest.fn(async (sql) => {
                if (sql.includes('FROM ads WHERE sponsor_id')) {
                    return [[{ id: 10, title: 'Promo', price_shilling: 4000, schedule_hours: 2, schedule_start: nowIso, expires_at: new Date(Date.now() + 3600000).toISOString(), payment_status: 'paid', paid_at: nowIso, approved: 1, is_active: 1 }]];
                }
                if (sql.includes('FROM ad_views')) {
                    return [[{ ad_id: 10, ts: nowIso }, { ad_id: 10, ts: nowIso }]];
                }
                if (sql.includes('FROM ad_cta_events')) {
                    return [[{ ad_id: 10, ts: nowIso }]];
                }
                if (sql.includes('FROM soko_order_items oi') && sql.includes('WHERE p.partner_id')) {
                    return [[{ product_id: 3, quantity: 2, subtotal: 12000, ts: nowIso }]];
                }
                if (sql.includes('FROM ads a') && sql.includes('LEFT JOIN soko_order_items')) {
                    return [[{ ad_id: 10, orders: 2, revenue: 12000 }]];
                }
                return [[]];
            })
        };

        const { app } = makeMockApp(mockDb, { sponsor_user: { id: 42, role: 'sponsor' } });
        const res = await request(app).get('/api/partner-workspace/analytics?range=7d');

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.totals).toEqual({
            v: 2,
            c: 1,
            p: 2,
            rev: 12000,
            spend: 4000
        });
        expect(res.body.campaigns[0].ctr).toBeCloseTo(0.5);
        expect(res.body.campaigns[0].roas).toBeCloseTo(3.0);
    });

    test('POST /api/partner-workspace/ads and /products accept multipart video and product image uploads and reject bad file types cleanly', async () => {
        const uploadedPaths = [];
        const mockDb = {
            execute: jest.fn(async (sql) => {
                if (sql.includes('SELECT * FROM partner_profiles')) {
                    return [[{ id: 1, user_id: 42, account_code: 'PART42', business_name: 'Upload Co', partnership_type: 'merchant', business_category: 'retail', contact_person: 'Amina', phone: '0711000001', email: 'a@b.co', status: 'approved' }]];
                }
                if (sql.startsWith('INSERT INTO soko_products')) {
                    return [{ insertId: 77 }];
                }
                if (sql.includes('SELECT * FROM soko_products WHERE id = ? LIMIT 1')) {
                    return [[{ id: 77, partner_id: 42, name: 'Coffee Pack', price: 8000, stock_qty: 10, status: 'active', image_url: '/uploads/soko/test.png', is_active: 1 }]];
                }
                if (sql.startsWith('INSERT INTO ads')) {
                    return [{ insertId: 88 }];
                }
                if (sql.includes('SELECT a.*') && sql.includes('FROM ads a')) {
                    return [[{ id: 88, sponsor_id: 42, title: 'Video Ad', description: 'Watch now', video_url: '/uploads/ads/test.mp4', image_url: '', duration: 15, price_shilling: 48000, payment_status: 'draft', approved: 0, is_active: 0 }]];
                }
                return [[]];
            })
        };

        const { app } = makeMockApp(mockDb, { sponsor_user: { id: 42, role: 'sponsor' } });

        const prodRes = await request(app)
            .post('/api/partner-workspace/products')
            .field('name', 'Coffee Pack')
            .field('price', '8000')
            .field('stock', '10')
            .attach('image', Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), { filename: 'product.png', contentType: 'image/png' });

        expect(prodRes.status).toBe(200);
        expect(prodRes.body.success).toBe(true);
        const prodInsert = mockDb.execute.mock.calls.find(([sql]) => sql.startsWith('INSERT INTO soko_products'));
        expect(prodInsert[1][9]).toMatch(/^\/uploads\/soko\/soko_.*\.png$/);
        uploadedPaths.push(path.join(REPO_ROOT, 'public', prodInsert[1][9]));

        const adRes = await request(app)
            .post('/api/partner-workspace/ads')
            .field('title', 'Video Ad')
            .field('body', 'Watch now')
            .field('start', new Date(Date.now() + 3600000).toISOString())
            .field('end', new Date(Date.now() + 86400000).toISOString())
            .field('intent', 'draft')
            .attach('media', Buffer.from('ftypmp42', 'utf8'), { filename: 'promo.mp4', contentType: 'video/mp4' });

        expect(adRes.status).toBe(200);
        expect(adRes.body.success).toBe(true);
        const adInsert = mockDb.execute.mock.calls.find(([sql]) => sql.startsWith('INSERT INTO ads'));
        expect(adInsert[1][3]).toMatch(/^\/uploads\/ads\/ad_.*\.mp4$/);
        uploadedPaths.push(path.join(REPO_ROOT, 'public', adInsert[1][3]));

        const badRes = await request(app)
            .post('/api/partner-workspace/ads')
            .field('title', 'Bad File Ad')
            .field('body', 'Invalid')
            .attach('media', Buffer.from('hello'), { filename: 'malware.exe', contentType: 'application/x-msdownload' });

        expect(badRes.status).toBe(400);
        expect(badRes.body.success).toBe(false);

        // Chunked video upload + preuploadedMediaUrl ad creation
        const c1 = await request(app)
            .post('/api/partner-workspace/uploads/chunk')
            .field('uploadId', 'chunk_test_42')
            .field('index', '0')
            .attach('chunk', Buffer.from('00000018667479706d703432', 'hex'), 'c0.bin');
        expect(c1.status).toBe(200);

        const st = await request(app)
            .get('/api/partner-workspace/uploads/status?uploadId=chunk_test_42');
        expect(st.status).toBe(200);
        expect(st.body.uploaded).toEqual([0]);

        const c2 = await request(app)
            .post('/api/partner-workspace/uploads/chunk')
            .field('uploadId', 'chunk_test_42')
            .field('index', '1')
            .attach('chunk', Buffer.from('00000000', 'hex'), 'c1.bin');
        expect(c2.status).toBe(200);

        const comp = await request(app)
            .post('/api/partner-workspace/uploads/complete')
            .send({ uploadId: 'chunk_test_42', totalChunks: 2, filename: 'promo.mp4', mime: 'video/mp4' });
        expect(comp.status).toBe(200);
        expect(comp.body.mediaUrl).toMatch(/^\/uploads\/ads\/ad_.*\.mp4$/);
        uploadedPaths.push(path.join(REPO_ROOT, 'public', comp.body.mediaUrl));

        const chunkAdRes = await request(app)
            .post('/api/partner-workspace/ads')
            .send({
                title: 'Chunked Video Ad',
                body: 'Fast parallel chunk upload',
                start: new Date(Date.now() + 3600000).toISOString(),
                end: new Date(Date.now() + 86400000).toISOString(),
                intent: 'draft',
                uploadedMediaUrl: comp.body.mediaUrl,
            });
        expect(chunkAdRes.status).toBe(200);
        expect(chunkAdRes.body.success).toBe(true);

        for (const p of uploadedPaths) {
            try { fs.unlinkSync(p); } catch {}
        }
    });
});
