jest.mock('../utils/logger', () => ({ error: jest.fn() }));

const { recordProviderStatus } = require('../utils/paymentState');

function executor(initialStatus) {
  const row = { status: initialStatus, processed: 1 };
  const execute = jest.fn(async (sql, params = []) => {
    if (sql.includes('UPDATE clickpesa_transactions')) {
      const observed = String(params[0]).toUpperCase();
      const paid = ['SUCCESS', 'SETTLED', 'COMPLETED'].includes(String(row.status).toUpperCase());
      if (!(paid && !['SUCCESS', 'SETTLED', 'COMPLETED'].includes(observed))) row.status = observed;
      return [{ affectedRows: 1 }];
    }
    if (sql.includes('SELECT status, processed')) return [[row]];
    return [{ affectedRows: 1 }];
  });
  return { execute, row };
}

test('a delayed failure callback cannot downgrade a successful payment and is recorded for review', async () => {
  const db = executor('SUCCESS');
  const result = await recordProviderStatus(db, 'HB-OK', 'FAILED', { status: 'FAILED' }, 'provider-1');

  expect(result).toEqual({ applied: false, conflict: true, status: 'SUCCESS' });
  expect(db.row.status).toBe('SUCCESS');
  expect(db.execute).toHaveBeenCalledWith(expect.stringContaining('INSERT IGNORE INTO payment_events'), [
    'provider-1', 'HB-OK', expect.any(String), 'Paid transaction later reported FAILED'
  ]);
});

test('a successful provider observation is persisted normally', async () => {
  const db = executor('PENDING');
  const result = await recordProviderStatus(db, 'HB-PENDING', 'SETTLED', { status: 'SETTLED' });
  expect(result).toEqual({ applied: true, conflict: false, status: 'SETTLED' });
  expect(db.row.status).toBe('SETTLED');
});
