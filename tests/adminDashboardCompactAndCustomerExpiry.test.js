const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');

const REPO_ROOT = path.resolve(__dirname, '..');

describe('Admin compact responsive design system & Customers expiry column', () => {
    describe('Backend /api/admin/business/customers expiry fields & sorting', () => {
        afterEach(() => {
            jest.resetModules();
            jest.clearAllMocks();
        });

        test('GET /customers selects u.usage_until AS expires_at and supports sort=usage_until', async () => {
            const executedQueries = [];
            const mockExecute = jest.fn(async (sql, params) => {
                executedQueries.push({ sql, params });
                if (sql.includes('COUNT(*) as total')) {
                    return [[{ total: 1 }]];
                }
                return [[
                    {
                        id: 42,
                        name: 'Amina Juma',
                        phone_number: '255712345678',
                        email: 'amina@example.com',
                        is_active: 1,
                        role: 'customer',
                        created_at: '2026-12-10T10:00:00.000Z',
                        last_login: '2026-12-12T08:00:00.000Z',
                        package: 'Daily Unlimited',
                        moneyspent: 2000,
                        usage_until: '2026-12-13T10:00:00.000Z',
                        expires_at: '2026-12-13T10:00:00.000Z',
                        payment_count: 1,
                        total_payments: 2000,
                        vouchers_redeemed: 0,
                        last_activity: null
                    }
                ]];
            });

            jest.doMock('../middleware/authMiddleware', () => ({
                adminAuth: (req, res, next) => {
                    req.admin = { id: 1, role: 'admin' };
                    next();
                }
            }));
            jest.doMock('../config/database', () => ({
                execute: mockExecute
            }));

            const businessRouter = require('../routes/business');
            const app = express();
            app.use('/api/admin/business', businessRouter);

            const res = await request(app)
                .get('/api/admin/business/customers')
                .query({ sort: 'usage_until', order: 'ASC', page: 1, limit: 20 });

            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
            expect(res.body.customers).toHaveLength(1);
            expect(res.body.customers[0].usage_until).toBe('2026-12-13T10:00:00.000Z');
            expect(res.body.customers[0].expires_at).toBe('2026-12-13T10:00:00.000Z');

            const selectQuery = executedQueries.find((q) => q.sql.includes('FROM users u') && q.sql.includes('ORDER BY'));
            expect(selectQuery).toBeDefined();
            expect(selectQuery.sql).toContain('u.usage_until');
            expect(selectQuery.sql).toContain('u.usage_until AS expires_at');
            expect(selectQuery.sql).toContain('ORDER BY u.usage_until ASC');
        });

        test('GET /customers/:id returns usage_until and expires_at', async () => {
            const executedQueries = [];
            const mockExecute = jest.fn(async (sql, params) => {
                executedQueries.push({ sql, params });
                if (sql.includes('WHERE u.id = ?')) {
                    return [[{
                        id: 42,
                        name: 'Amina Juma',
                        phone_number: '255712345678',
                        role: 'customer',
                        is_active: 1,
                        usage_until: '2026-12-13T10:00:00.000Z',
                        expires_at: '2026-12-13T10:00:00.000Z'
                    }]];
                }
                return [[]];
            });

            jest.doMock('../middleware/authMiddleware', () => ({
                adminAuth: (req, res, next) => {
                    req.admin = { id: 1, role: 'admin' };
                    next();
                }
            }));
            jest.doMock('../config/database', () => ({
                execute: mockExecute
            }));

            const businessRouter = require('../routes/business');
            const app = express();
            app.use('/api/admin/business', businessRouter);

            const res = await request(app).get('/api/admin/business/customers/42');

            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
            expect(res.body.customer.usage_until).toBe('2026-12-13T10:00:00.000Z');
            expect(res.body.customer.expires_at).toBe('2026-12-13T10:00:00.000Z');

            const userQuery = executedQueries.find((q) => q.sql.includes('WHERE u.id = ?'));
            expect(userQuery).toBeDefined();
            expect(userQuery.sql).toContain('usage_until AS expires_at');
        });
    });

    describe('Frontend Admin UI & Customers view invariants', () => {
        test('AdminLayout enables compactAdmin and DashboardLayout attaches .admin-ui scope', () => {
            const adminLayout = fs.readFileSync(
                path.join(REPO_ROOT, 'frontend/src/layouts/AdminLayout.vue'),
                'utf8'
            );
            const dashboardLayout = fs.readFileSync(
                path.join(REPO_ROOT, 'frontend/src/components/DashboardLayout.vue'),
                'utf8'
            );
            const mainCss = fs.readFileSync(
                path.join(REPO_ROOT, 'frontend/src/styles/main.css'),
                'utf8'
            );

            expect(adminLayout).toMatch(/compactAdmin|compact-admin/);
            expect(dashboardLayout).toContain('compactAdmin');
            expect(dashboardLayout).toContain("'admin-ui': compactAdmin");

            expect(mainCss).toContain('.admin-ui');
            expect(mainCss).toContain('@media (max-width: 1024px)');
            expect(mainCss).toContain('@media (max-width: 640px)');
            expect(mainCss).toContain('.admin-ui .stat-card');
            expect(mainCss).toContain('.admin-ui .re-table');
            expect(mainCss).toContain('.admin-ui .section-card[style*="padding: 4px"]');
        });

        test('Users.vue renders expiry date in table rows, detail modal, and CSV export using expiryOf()', () => {
            const usersVue = fs.readFileSync(
                path.join(REPO_ROOT, 'frontend/src/views/admin/Users.vue'),
                'utf8'
            );

            expect(usersVue).toContain('function expiryOf');
            expect(usersVue).toContain('c?.usage_until || c?.expires_at');
            expect(usersVue).toContain('expiryOf(c)');
            expect(usersVue).toContain('expiryOf(detailCustomer)');
            expect(usersVue).toContain("'Expires'");
        });

        test('Compliance.vue avoids hardcoded full-viewport double padding wrapper', () => {
            const complianceVue = fs.readFileSync(
                path.join(REPO_ROOT, 'frontend/src/views/admin/Compliance.vue'),
                'utf8'
            );
            expect(complianceVue).not.toContain('min-height: 100vh; padding: 24px');
        });

        test('Every table in admin tab views has a horizontal scroll container for mobile/tablet', () => {
            const adminViewsDir = path.join(REPO_ROOT, 'frontend/src/views/admin');
            const vueFiles = fs.readdirSync(adminViewsDir).filter((f) => f.endsWith('.vue')).sort();
            const unwrapped = [];

            for (const file of vueFiles) {
                const lines = fs.readFileSync(path.join(adminViewsDir, file), 'utf8').split('\n');
                lines.forEach((line, idx) => {
                    if (line.includes('<table')) {
                        const nearby = lines.slice(Math.max(0, idx - 3), idx).join(' ');
                        if (!nearby.includes('overflow-x-auto') && !nearby.includes('-scroll')) {
                            unwrapped.push(`${file}:${idx + 1}`);
                        }
                    }
                });
            }

            expect(unwrapped).toEqual([]);
        });
    });
});
