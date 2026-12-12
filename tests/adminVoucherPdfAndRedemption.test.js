'use strict';

jest.mock('../config/database', () => ({
    execute: jest.fn(async () => [[]]),
    getConnection: jest.fn()
}));
jest.mock('../utils/mikrotik', () => ({
    addUserToRouter: jest.fn(async () => true),
    getRouterConnection: jest.fn()
}));
jest.mock('../utils/mediaDuration', () => ({
    getMp4DurationSeconds: jest.fn()
}));

const db = require('../config/database');
const mikrotikService = require('../utils/mikrotik');
const adminController = require('../controllers/adminController');
const hotspotController = require('../controllers/hotspotController');
const { generateVoucherBatchPdf } = require('../utils/voucherPdf');

function makeRes() {
    return {
        statusCode: 200,
        headers: {},
        set(k, v) { this.headers[k] = v; return this; },
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
        send(body) { this.body = body; return this; }
    };
}

describe('Admin voucher generation, A4 PDF export & customer internet connection', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        db.getConnection.mockResolvedValue(null);
    });

    test('generateVoucher resolves package IDs from live packages table and inserts codes + batch totals', async () => {
        const txConn = {
            beginTransaction: jest.fn(async () => {}),
            commit: jest.fn(async () => {}),
            rollback: jest.fn(async () => {}),
            release: jest.fn(),
            execute: jest.fn(async (sql) => {
                if (/SELECT MAX\(id\) as maxId FROM voucher_batches/i.test(sql)) return [[{ maxId: 4 }]];
                if (/INSERT INTO voucher_batches/i.test(sql)) return [{ insertId: 5 }];
                if (/SELECT id FROM vouchers WHERE voucher_code = \?/i.test(sql)) return [[]];
                return [[]];
            })
        };
        db.getConnection.mockResolvedValueOnce(txConn);
        db.execute.mockResolvedValueOnce([[
            { id: 1, name: 'MASAA 6', price: 500, duration_hours: 6, is_active: 1 },
            { id: 2, name: 'MASAA 24', price: 1000, duration_hours: 24, is_active: 1 }
        ]]);

        const res = makeRes();
        await adminController.generateVoucher({
            body: { issuedto: 'Agent Ali', vouchers: { '1': 2, '2': 1 } },
            session: { admin_user: { id: 9 } }
        }, res);

        expect(res.statusCode).toBe(200);
        expect(res.body).toMatchObject({
            success: true,
            batchId: 5,
            count: 3,
            totalValue: 2000,
            pdfUrl: '/api/admin/vouchers/batch/5/pdf'
        });
        const insertCall = txConn.execute.mock.calls.find(([sql]) => /INSERT INTO vouchers/i.test(sql));
        expect(insertCall).toBeDefined();
        expect(insertCall[1]).toHaveLength(3 * 8);
        expect(txConn.commit).toHaveBeenCalledTimes(1);
    });

    test('generateVoucher rejects unknown package ID without inserting empty batch', async () => {
        db.execute.mockResolvedValueOnce([[{ id: 1, name: 'MASAA 6', price: 500, duration_hours: 6, is_active: 1 }]]);
        const res = makeRes();
        await adminController.generateVoucher({
            body: { issuedto: 'Agent Ali', vouchers: { '999': 5 } },
            session: { admin_user: { id: 9 } }
        }, res);
        expect(res.statusCode).toBe(400);
        expect(db.getConnection).not.toHaveBeenCalled();
    });

    test('downloadBatchPdf streams valid multi-page A4 PDF binary containing generated voucher codes', async () => {
        const sampleVouchers = Array.from({ length: 14 }, (_, idx) => ({
            voucher_code: `HOT1000${String(idx).padStart(2, '0')}`,
            price: 1000,
            is_used: 0,
            expires_at: '2027-12-12T00:00:00Z',
            package_name: 'MASAA 24',
            duration_hours: 24
        }));
        db.execute
            .mockResolvedValueOnce([[{ id: 5, batch_name: 'BATCH-DEC-005', issued_to: 'Agent Ali', total_vouchers: 14, total_value: 14000, created_at: '2026-12-12T10:00:00Z' }]])
            .mockResolvedValueOnce([sampleVouchers]);

        const res = makeRes();
        await adminController.downloadBatchPdf({ params: { batchId: '5' } }, res);

        expect(res.statusCode).toBe(200);
        expect(res.headers['Content-Type']).toBe('application/pdf');
        expect(res.headers['Content-Disposition']).toContain('hotbando-BATCH-DEC-005.pdf');
        expect(Buffer.isBuffer(res.body)).toBe(true);
        const text = res.body.toString('utf8');
        expect(text.startsWith('%PDF-1.4\n')).toBe(true);
        expect(text.trim().endsWith('%%EOF')).toBe(true);
        expect(text).toContain('HOT100000');
        expect(text).toContain('HOT100013');
        expect(text).toContain('Page 2/2');

        const standalone = generateVoucherBatchPdf({ batchInfo: { batch_name: 'EMPTY' }, vouchers: [] });
        expect(standalone.toString('utf8')).toContain('%PDF-1.4');
    });

    test('customer redeems generated voucher code (case/whitespace normalized) and binds MAC before router activation', async () => {
        const callOrder = [];
        db.execute.mockImplementation(async (sql) => {
            if (/SELECT v\.\*, p\.duration_hours/i.test(sql)) {
                return [[{
                    id: 77, voucher_code: 'HOT482910', package_id: 2, package_name: 'MASAA 24',
                    duration_hours: 24, data_limit_mb: 0, price: 1000, is_used: 0
                }]];
            }
            if (/UPDATE vouchers SET is_used = 1/i.test(sql)) return [{ affectedRows: 1 }];
            if (/SELECT usage_start, usage_until/i.test(sql)) return [[{ usage_start: null, usage_until: null, paid_bytes_remaining: 0, paid_data_limit_bytes: 0 }]];
            if (/SELECT \* FROM users WHERE id = \?/i.test(sql)) return [[{ id: 5, name: 'Rob', phone_number: '0712345678', package: 'MASAA 24' }]];
            if (/SELECT router_id FROM mikrotiks WHERE router_id = \?/i.test(sql)) return [[{ router_id: 'HB-RB2011' }]];
            if (/UPDATE users SET mac_address = \?, last_router_id = \?/i.test(sql)) {
                callOrder.push('bind');
                return [{ affectedRows: 1 }];
            }
            return [[]];
        });
        mikrotikService.addUserToRouter.mockImplementationOnce(async () => {
            callOrder.push('addUserToRouter');
            return true;
        });

        const res = makeRes();
        await hotspotController.voucher({
            ip: '41.59.10.20',
            body: { voucher_code: '  hot482910  ' },
            session: {
                hotbando_user: { id: 5, name: 'Rob' },
                portalIdentityVerified: true,
                portalClientIP: '41.59.10.20',
                hotspotClientIP: '10.5.50.104',
                onWifi: true,
                routerID: 'HB-RB2011',
                mac: '4E:7E:8C:EA:3C:FB'
            }
        }, res);

        expect(res.body).toMatchObject({ success: 'success', routerConnected: true, package: 'MASAA 24' });
        expect(callOrder).toEqual(['bind', 'addUserToRouter']);
        expect(mikrotikService.addUserToRouter).toHaveBeenCalledWith('4E:7E:8C:EA:3C:FB', 'HB-RB2011', expect.any(Number), 0);
    });
});
