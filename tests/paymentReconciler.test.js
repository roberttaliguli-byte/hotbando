jest.mock('../config/database', () => ({ execute: jest.fn(), getConnection: jest.fn() }));
jest.mock('../utils/clickpesa', () => ({ queryPaymentStatus: jest.fn() }));
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
jest.mock('../controllers/clickpesaController', () => ({ processAndActivate: jest.fn() }));

const db = require('../config/database');
const clickpesa = require('../utils/clickpesa');
const { processAndActivate } = require('../controllers/clickpesaController');
const { reconcilePayments, _nextDelaySeconds } = require('../services/paymentReconciler');

function configure(rows) {
  const claimed = [];
  const conn = {
    beginTransaction: jest.fn().mockResolvedValue(),
    commit: jest.fn().mockResolvedValue(),
    rollback: jest.fn().mockResolvedValue(),
    release: jest.fn(),
    execute: jest.fn(async (sql, params = []) => {
      if (sql.includes('SELECT r.order_reference')) return [rows];
      if (sql.includes('SET state = \'processing\'')) claimed.push(params[1]);
      return [{ affectedRows: 1 }];
    })
  };
  db.getConnection.mockResolvedValue(conn);
  db.execute.mockResolvedValue([{ affectedRows: 1 }]);
  return { conn, claimed };
}

describe('durable ClickPesa reconciliation', () => {
  beforeEach(() => jest.clearAllMocks());

  test('restarts with persisted attempts and fulfills a previously confirmed transaction without another provider request', async () => {
    configure([{ order_reference: 'HB-RESTART', attempt_count: 2, status: 'SUCCESS', clickpesa_response: '{"status":"SUCCESS"}' }]);
    processAndActivate.mockResolvedValueOnce({ activated: true });

    await expect(reconcilePayments()).resolves.toBe(1);
    expect(clickpesa.queryPaymentStatus).not.toHaveBeenCalled();
    expect(processAndActivate).toHaveBeenCalledWith('HB-RESTART', { status: 'SUCCESS' });
    expect(db.execute).toHaveBeenCalledWith(expect.stringContaining("SET state = 'completed'"), expect.any(Array));
  });

  test('uses row leases and SKIP LOCKED so concurrent workers claim distinct due orders', async () => {
    const { conn, claimed } = configure([
      { order_reference: 'HB-A', attempt_count: 0, status: 'PENDING' },
      { order_reference: 'HB-B', attempt_count: 0, status: 'PENDING' },
    ]);
    clickpesa.queryPaymentStatus.mockResolvedValue({ status: 'PENDING' });

    await reconcilePayments();
    const select = conn.execute.mock.calls.find(([sql]) => sql.includes('SELECT r.order_reference'))[0];
    expect(select).toContain('FOR UPDATE SKIP LOCKED');
    expect(claimed).toEqual(['HB-A', 'HB-B']);
    expect(db.execute).toHaveBeenCalledWith(expect.stringContaining('locked_by = ?'), expect.any(Array));
  });

  test('isolates two permanently failing orders and still fulfills healthy orders in the batch', async () => {
    const rows = [
      { order_reference: 'HB-BAD-1', attempt_count: 1, status: 'PENDING' },
      { order_reference: 'HB-BAD-2', attempt_count: 1, status: 'PENDING' },
      { order_reference: 'HB-GOOD-1', attempt_count: 0, status: 'PENDING' },
      { order_reference: 'HB-GOOD-2', attempt_count: 0, status: 'PENDING' },
    ];
    configure(rows);
    clickpesa.queryPaymentStatus.mockImplementation(async (ref) => {
      if (ref.includes('BAD')) throw new Error('provider timeout');
      return { status: 'SUCCESS', amount: 500, currency: 'TZS' };
    });
    processAndActivate.mockResolvedValue({ activated: true });

    await expect(reconcilePayments()).resolves.toBe(2);
    expect(db.execute).toHaveBeenCalledWith(
      expect.stringContaining("SET state = 'pending', attempt_count = ?"),
      expect.arrayContaining([2, expect.any(Number), 'provider timeout'])
    );
    expect(db.execute).toHaveBeenCalledWith(expect.stringContaining("SET state = 'completed'"), expect.any(Array));
    expect(processAndActivate).toHaveBeenCalledTimes(2);
  });

  test('moves a transaction to manual review after its persisted retry budget is exhausted', async () => {
    configure([{ order_reference: 'HB-REVIEW', attempt_count: 11, status: 'SUCCESS', clickpesa_response: null }]);
    processAndActivate.mockRejectedValueOnce(new Error('ledger database unavailable'));

    await expect(reconcilePayments()).resolves.toBe(0);
    expect(db.execute).toHaveBeenCalledWith(
      expect.stringContaining("SET state = 'manual_review'"),
      [12, 'ledger database unavailable', 'HB-REVIEW', expect.any(String)]
    );
  });

  test('uses bounded exponential backoff', () => {
    expect(_nextDelaySeconds(1)).toBe(30);
    expect(_nextDelaySeconds(2)).toBe(120);
    expect(_nextDelaySeconds(100)).toBe(86400);
  });

  test('a database claim failure propagates instead of discarding due transactions', async () => {
    const conn = {
      beginTransaction: jest.fn().mockResolvedValue(),
      execute: jest.fn().mockRejectedValue(new Error('database offline')),
      rollback: jest.fn().mockResolvedValue(), release: jest.fn()
    };
    db.execute.mockResolvedValue([{ affectedRows: 1 }]);
    db.getConnection.mockResolvedValue(conn);

    await expect(reconcilePayments()).rejects.toThrow('database offline');
    expect(conn.rollback).toHaveBeenCalledTimes(1);
  });
});
