jest.mock('../config/database', () => ({ getConnection: jest.fn() }));
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
jest.mock('../utils/packageEntitlement', () => ({ extendUserPackage: jest.fn() }));
jest.mock('../services/routerSplit', () => ({ recordRouterSplit: jest.fn().mockResolvedValue({ skipped: 'not_router_sale' }) }));
jest.mock('../utils/pendingGrants', () => ({ createGiftGrant: jest.fn() }));
jest.mock('../services/applicationFulfillment', () => ({ fulfillApplicationFee: jest.fn() }));

const db = require('../config/database');
const { recordRouterSplit } = require('../services/routerSplit');
const { fulfillOrder } = require('../services/paymentFulfillment');
const { extendUserPackage } = require('../utils/packageEntitlement');
const { createGiftGrant } = require('../utils/pendingGrants');
const { fulfillApplicationFee } = require('../services/applicationFulfillment');

const goodEvidence = {
  amount: 250,
  currency: 'TZS',
  providerStatus: 'SUCCESS',
  providerOrderReference: 'CP-77',
  providerPhone: '255712345678',
  providerRef: 'provider-77'
};

function database({
  ledgerInsertError = null, processed = 0, ledgerRows = [], purpose = 'wallet_topup',
  userId = 7, extraData = '{}', packageRows = [{ id: 4, duration_hours: 24 }], userRows = [{ id: 7 }],
} = {}) {
  const tx = {
    id: 77,
    order_reference: 'CP-77',
    processed,
    status: 'SUCCESS',
    purpose,
    user_id: userId,
    phone: '0712345678',
    amount: '250.00',
    extra_data: typeof extraData === 'string' ? extraData : JSON.stringify(extraData),
    clickpesa_id: 'provider-77'
  };
  const ledger = ledgerRows;
  const conn = {
    beginTransaction: jest.fn().mockResolvedValue(),
    commit: jest.fn().mockResolvedValue(),
    rollback: jest.fn().mockResolvedValue(),
    release: jest.fn(),
    execute: jest.fn(async (sql, params = []) => {
      if (sql.includes('SELECT * FROM clickpesa_transactions')) return [[tx]];
      if (sql.includes('SELECT * FROM packages')) return [packageRows];
      if (sql.includes('SELECT id FROM packages')) return [packageRows.map(({ id }) => ({ id }))];
      if (sql.includes('SELECT * FROM users')) return [userRows];
      if (sql.includes('SELECT id FROM users')) return [userRows];
      if (sql.includes('SELECT id FROM users WHERE id = ? AND role')) return [userRows];
      if (sql.includes('SELECT id, balance FROM wallets')) return [[{ id: 3, balance: '0.00' }]];
      if (sql.includes('SELECT id, business_id, partner_id')) return [ledger];
      if (sql.includes('INSERT INTO payment_ledger')) {
        if (ledgerInsertError) throw ledgerInsertError;
        ledger.push({
          id: 88,
          business_id: params[0], partner_id: params[1], customer_id: params[2],
          order_reference: params[3], clickpesa_transaction_id: params[4],
          type: 'payment', amount: params[5], currency: params[6], status: 'completed',
          provider: 'clickpesa', provider_ref: params[7], description: params[8], metadata: params[9]
        });
        return [{ insertId: 88, affectedRows: 1 }];
      }
      if (sql.includes('UPDATE clickpesa_transactions SET status')) {
        tx.status = params[0];
        tx.processed = 1;
      }
      return [{ affectedRows: 1 }];
    })
  };
  return { tx, ledger, conn };
}

describe('ClickPesa payment ledger and recovery', () => {
  beforeEach(() => jest.clearAllMocks());

  test('valid package purchase activates and persists entitlement before processing', async () => {
    const state = database({ purpose: 'package_purchase', extraData: { package_id: 4 } });
    extendUserPackage.mockResolvedValueOnce({ usageUntil: new Date(Date.now() + 86400000) });
    db.getConnection.mockResolvedValue(state.conn);

    await expect(fulfillOrder('CP-77', goodEvidence)).resolves.toEqual({
      activated: true,
      message: expect.any(String),
    });
    expect(extendUserPackage).toHaveBeenCalledWith(state.conn, 7, { id: 4, duration_hours: 24 });
    expect(state.conn.execute.mock.calls.some(([sql]) => sql.includes('INSERT INTO payments'))).toBe(true);
    expect(state.tx.processed).toBe(1);
    expect(state.conn.commit).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['missing package identifier', { purpose: 'package_purchase', extraData: {} }, 'no package identifier'],
    ['missing package row', { purpose: 'package_purchase', extraData: { package_id: 4 }, packageRows: [] }, 'does not exist'],
    ['missing customer row', { purpose: 'package_purchase', extraData: { package_id: 4 }, userRows: [] }, 'does not exist'],
    ['unknown purpose', { purpose: 'gift_purchase' }, 'Unsupported ClickPesa payment purpose'],
  ])('rolls back when fulfillment has %s', async (_name, options, error) => {
    const state = database(options);
    db.getConnection.mockResolvedValue(state.conn);

    await expect(fulfillOrder('CP-77', goodEvidence)).rejects.toThrow(error);
    expect(state.tx.processed).toBe(0);
    expect(state.ledger).toHaveLength(0);
    expect(state.conn.rollback).toHaveBeenCalledTimes(1);
    expect(state.conn.commit).not.toHaveBeenCalled();
  });

  test('gift fulfillment grants the recipient without activating the buyer', async () => {
    const state = database({
      purpose: 'package_purchase',
      extraData: { package_id: 4, gift: true, recipient_user_id: 9 },
    });
    db.getConnection.mockResolvedValue(state.conn);

    await expect(fulfillOrder('CP-77', goodEvidence)).resolves.toEqual({
      gifted: true,
      message: expect.any(String),
    });
    expect(createGiftGrant).toHaveBeenCalledWith(state.conn, 9, 4, 'CP-77', '0712345678');
    expect(extendUserPackage).not.toHaveBeenCalled();
  });

  test('gift purchase for an unregistered recipient creates one voucher and does not activate the buyer', async () => {
    const state = database({
      purpose: 'package_purchase',
      extraData: { package_id: 4, gift: true, recipient_phone: '255700000000', recipient_user_id: null },
    });
    db.getConnection.mockResolvedValue(state.conn);

    const result = await fulfillOrder('CP-77', goodEvidence);
    expect(result.voucher).toMatch(/^HB-/);
    expect(state.conn.execute.mock.calls.some(([sql]) => sql.includes('INSERT INTO vouchers'))).toBe(true);
    expect(extendUserPackage).not.toHaveBeenCalled();
    expect(state.tx.processed).toBe(1);
  });

  test('application fee is processed only after account fulfillment succeeds', async () => {
    const state = database({ purpose: 'application_fee', extraData: { application_id: 18, role: 'reseller' }, userId: null });
    fulfillApplicationFee.mockResolvedValueOnce({ applicationId: 18, userId: 21 });
    db.getConnection.mockResolvedValue(state.conn);

    await expect(fulfillOrder('CP-77', goodEvidence)).resolves.toEqual(expect.objectContaining({ applicationId: 18 }));
    expect(fulfillApplicationFee).toHaveBeenCalledWith(state.conn, 'CP-77', expect.objectContaining({ application_id: 18 }));
    expect(state.tx.processed).toBe(1);
    expect(state.ledger).toHaveLength(1);
  });

  test('application account failure rolls the payment and ledger back for retry', async () => {
    const state = database({ purpose: 'application_fee', extraData: { application_id: 18 }, userId: null });
    fulfillApplicationFee.mockRejectedValueOnce(new Error('application account write failed'));
    db.getConnection.mockResolvedValue(state.conn);

    await expect(fulfillOrder('CP-77', goodEvidence)).rejects.toThrow('application account write failed');
    expect(state.tx.processed).toBe(0);
    expect(state.ledger).toHaveLength(0);
    expect(state.conn.rollback).toHaveBeenCalledTimes(1);
  });

  test('writes a single ledger payment within the fulfillment transaction', async () => {
    const state = database();
    db.getConnection.mockResolvedValue(state.conn);

    await expect(fulfillOrder('CP-77', goodEvidence)).resolves.toEqual({ message: 'Salio limeongezwa!' });

    expect(state.ledger).toHaveLength(1);
    expect(state.ledger[0]).toEqual(expect.objectContaining({
      customer_id: 7, order_reference: 'CP-77', clickpesa_transaction_id: 77,
      amount: '250.00', currency: 'TZS', provider_ref: 'provider-77'
    }));
    expect(state.conn.commit).toHaveBeenCalledTimes(1);
    expect(state.conn.rollback).not.toHaveBeenCalled();
  });

  test('a repeated callback is idempotent and does not insert a second ledger row', async () => {
    const state = database();
    const secondConn = { ...state.conn,
      beginTransaction: jest.fn().mockResolvedValue(), commit: jest.fn().mockResolvedValue(),
      rollback: jest.fn().mockResolvedValue(), release: jest.fn()
    };
    db.getConnection.mockResolvedValueOnce(state.conn).mockResolvedValueOnce(secondConn);

    await fulfillOrder('CP-77', goodEvidence);
    await expect(fulfillOrder('CP-77', goodEvidence)).resolves.toEqual({ alreadyProcessed: true });

    expect(state.ledger).toHaveLength(1);
    expect(secondConn.commit).toHaveBeenCalledTimes(1);
  });

  test('reconstructs a missing ledger row only after validating a processed payment', async () => {
    const state = database({ processed: 1 });
    db.getConnection.mockResolvedValue(state.conn);

    await expect(fulfillOrder('CP-77', goodEvidence)).resolves.toEqual({ alreadyProcessed: true });
    expect(state.ledger).toHaveLength(1);
    expect(state.conn.commit).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['provider has not confirmed success', { providerStatus: 'PENDING' }],
    ['wrong settled amount', { amount: 900 }],
    ['wrong currency', { currency: 'USD' }],
    ['wrong customer phone', { providerPhone: '255700000000' }],
    ['wrong order reference', { providerOrderReference: 'CP-OTHER' }]
  ])('does not recover a missing ledger record with %s', async (_label, override) => {
    const state = database({ processed: 1 });
    db.getConnection.mockResolvedValue(state.conn);

    await expect(fulfillOrder('CP-77', { ...goodEvidence, ...override })).rejects.toThrow();
    expect(state.ledger).toHaveLength(0);
    expect(state.conn.rollback).toHaveBeenCalledTimes(1);
    expect(state.conn.commit).not.toHaveBeenCalled();
  });

  test('rejects an existing ledger row with a customer identity conflict', async () => {
    const state = database({ processed: 1, ledgerRows: [{
      id: 88, business_id: null, partner_id: null, customer_id: 99,
      order_reference: 'CP-77', clickpesa_transaction_id: 77, type: 'payment',
      amount: '250.00', currency: 'TZS', status: 'completed', provider: 'clickpesa',
      provider_ref: 'provider-77', description: 'other', metadata: '{"extra":{}}'
    }] });
    db.getConnection.mockResolvedValue(state.conn);

    await expect(fulfillOrder('CP-77', goodEvidence)).rejects.toThrow('Payment ledger conflict');
    expect(state.conn.rollback).toHaveBeenCalledTimes(1);
  });

  test('does not invalidate an existing historical ledger attribution after router ownership changes', async () => {
    const state = database({ processed: 1, extraData: { router_id: 'router-1' }, ledgerRows: [{
      id: 88, business_id: null, partner_id: 55, customer_id: 7,
      order_reference: 'CP-77', clickpesa_transaction_id: 77, type: 'payment',
      amount: '250.00', currency: 'TZS', status: 'completed', provider: 'clickpesa',
      provider_ref: 'provider-77', description: 'wallet_topup', metadata: '{"customer_phone":"255712345678"}'
    }] });
    db.getConnection.mockResolvedValue(state.conn);

    await expect(fulfillOrder('CP-77', goodEvidence)).resolves.toEqual({ alreadyProcessed: true });
    expect(state.conn.rollback).not.toHaveBeenCalled();
  });

  test('does not fabricate a missing historical ledger owner when no snapshot exists', async () => {
    const state = database({ processed: 1, extraData: { router_id: 'router-1' } });
    db.getConnection.mockResolvedValue(state.conn);

    await expect(fulfillOrder('CP-77', goodEvidence)).rejects.toThrow('historical router ownership snapshot');
    expect(state.ledger).toHaveLength(0);
    expect(state.conn.rollback).toHaveBeenCalledTimes(1);
  });

  test('ledger database failure rolls back fulfillment for retry', async () => {
    const state = database({ ledgerInsertError: new Error('ledger unavailable') });
    db.getConnection.mockResolvedValue(state.conn);

    await expect(fulfillOrder('CP-77', goodEvidence)).rejects.toThrow('ledger unavailable');
    expect(state.conn.rollback).toHaveBeenCalledTimes(1);
    expect(state.conn.commit).not.toHaveBeenCalled();
    expect(state.conn.release).toHaveBeenCalledTimes(1);
  });

  test('reseller split failure rolls back the payment ledger and fulfillment transaction', async () => {
    const state = database();
    recordRouterSplit.mockRejectedValueOnce(new Error('commission write failed'));
    db.getConnection.mockResolvedValue(state.conn);

    await expect(fulfillOrder('CP-77', goodEvidence)).rejects.toThrow('commission write failed');
    expect(state.conn.rollback).toHaveBeenCalledTimes(1);
    expect(state.conn.commit).not.toHaveBeenCalled();
  });
});
