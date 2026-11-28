jest.mock('../config/database', () => ({ execute: jest.fn() }));
jest.mock('../utils/clickpesa', () => ({ queryPaymentStatus: jest.fn() }));
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn() }));
jest.mock('../controllers/clickpesaController', () => ({ processAndActivate: jest.fn() }));

const db = require('../config/database');
const clickpesa = require('../utils/clickpesa');
const { processAndActivate } = require('../controllers/clickpesaController');
const { reconcilePayments } = require('../services/paymentReconciler');

test('confirmed unprocessed payments remain eligible for retry beyond the pending-order age window', async () => {
  db.execute.mockImplementation(async (sql) => {
    if (sql.startsWith('SELECT order_reference')) {
      return [[{ order_reference: 'HB-RETRY', status: 'SUCCESS' }]];
    }
    return [{ affectedRows: 1 }];
  });
  clickpesa.queryPaymentStatus.mockResolvedValue({
    status: 'SUCCESS', amount: 500, currency: 'TZS', phoneNumber: '255712345678'
  });
  processAndActivate.mockResolvedValue({ activated: true });

  await expect(reconcilePayments()).resolves.toBe(1);

  const selectSql = db.execute.mock.calls[0][0];
  expect(selectSql).toContain("UPPER(status) IN ('SUCCESS', 'SETTLED', 'COMPLETED')");
  expect(selectSql).toContain('created_at > DATE_SUB(NOW(), INTERVAL 1 DAY)');
  expect(clickpesa.queryPaymentStatus).toHaveBeenCalledWith('HB-RETRY');
  expect(processAndActivate).toHaveBeenCalledWith('HB-RETRY', expect.objectContaining({ status: 'SUCCESS' }));
});
