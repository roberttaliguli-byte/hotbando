jest.mock('../config/database', () => ({
  getConnection: jest.fn()
}));
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
jest.mock('../utils/packageEntitlement', () => ({ extendUserPackage: jest.fn() }));
jest.mock('../services/routerSplit', () => ({ recordRouterSplit: jest.fn().mockResolvedValue({ skipped: 'not_router_sale' }) }));
jest.mock('../utils/pendingGrants', () => ({ createGiftGrant: jest.fn() }));

const db = require('../config/database');
const { fulfillOrder } = require('../services/paymentFulfillment');

function connection({ ledgerInsertError = null } = {}) {
  const tx = {
    id: 77,
    order_reference: 'CP-77',
    processed: 0,
    purpose: 'other',
    user_id: null,
    amount: '250.00',
    extra_data: '{}',
    clickpesa_id: 'provider-77'
  };
  const conn = {
    beginTransaction: jest.fn().mockResolvedValue(),
    commit: jest.fn().mockResolvedValue(),
    rollback: jest.fn().mockResolvedValue(),
    release: jest.fn(),
    execute: jest.fn(async (sql) => {
      if (sql.includes('SELECT * FROM clickpesa_transactions')) return [[tx]];
      if (sql.includes('SELECT id, order_reference, amount FROM payment_ledger')) return [[]];
      if (sql.includes('INSERT INTO payment_ledger')) {
        if (ledgerInsertError) throw ledgerInsertError;
        return [{ insertId: 88, affectedRows: 1 }];
      }
      return [{ affectedRows: 1 }];
    })
  };
  return conn;
}

describe('ClickPesa payment ledger', () => {
  beforeEach(() => jest.clearAllMocks());

  test('writes one ledger payment as part of fulfillment transaction', async () => {
    const conn = connection();
    db.getConnection.mockResolvedValue(conn);

    await expect(fulfillOrder('CP-77')).resolves.toEqual({});

    const ledgerInsert = conn.execute.mock.calls.find(([sql]) => sql.includes('INSERT INTO payment_ledger'));
    expect(ledgerInsert[1]).toEqual([null, null, null, 'CP-77', 77, '250.00', 'TZS', 'provider-77', 'other', '{"extra":{}}']);
    expect(conn.commit).toHaveBeenCalledTimes(1);
    expect(conn.rollback).not.toHaveBeenCalled();
  });

  test('ledger failure rolls back fulfillment so it can be retried', async () => {
    const conn = connection({ ledgerInsertError: new Error('ledger unavailable') });
    db.getConnection.mockResolvedValue(conn);

    await expect(fulfillOrder('CP-77')).rejects.toThrow('ledger unavailable');
    expect(conn.rollback).toHaveBeenCalledTimes(1);
    expect(conn.commit).not.toHaveBeenCalled();
    expect(conn.release).toHaveBeenCalledTimes(1);
  });
});
