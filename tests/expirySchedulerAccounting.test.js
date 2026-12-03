jest.mock('../config/database', () => ({ execute: jest.fn() }));
jest.mock('../utils/mikrotik', () => ({
    getRouterConnection: jest.fn(),
    removeUserFromRouter: jest.fn(),
}));
jest.mock('../utils/adPolicy', () => ({ purgeExpiredAds: jest.fn() }));
jest.mock('../services/withdrawalPayouts', () => ({ processWithdrawalPayouts: jest.fn() }));
jest.mock('../services/paymentReconciler', () => ({ reconcilePayments: jest.fn() }));

const db = require('../config/database');
const scheduler = require('../utils/expiryScheduler');

describe('expiry scheduler and RADIUS quota accounting', () => {
    beforeEach(() => {
        db.execute.mockReset().mockResolvedValue([[]]);
    });

    test('does not deduct disconnect bytes a second time after FreeRADIUS accounting', async () => {
        await scheduler.tick();

        const balanceDebit = db.execute.mock.calls.find(([sql]) =>
            /UPDATE\s+users\s+SET\s+free_bytes\s*=\s*GREATEST\s*\(/i.test(sql)
        );
        expect(balanceDebit).toBeUndefined();
    });
});
