jest.mock('../config/database', () => ({ execute: jest.fn() }));
jest.mock('../utils/clickpesa', () => ({ queryPaymentStatus: jest.fn() }));
jest.mock('../utils/logger', () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn() }));
jest.mock('../services/paymentEvidence', () => ({ resolvePaymentEvidence: jest.fn() }));

const db = require('../config/database');
const clickpesa = require('../utils/clickpesa');
const controller = require('../controllers/clickpesaController');

function response() {
  return {
    status: jest.fn(function (code) { this.statusCode = code; return this; }),
    json: jest.fn(function (body) { this.body = body; return this; }),
    get body() { return this._body; },
    set body(value) { this._body = value; },
  };
}

describe('processed ClickPesa customer status', () => {
  beforeEach(() => jest.clearAllMocks());

  test('status poll returns persisted completed state without calling ClickPesa or replaying fulfillment', async () => {
    db.execute.mockResolvedValueOnce([[
      { status: 'SUCCESS', processed: 1, purpose: 'package_purchase', user_id: 10,
        receipt_token_hash: null, extra_data: '{"package_id":4}', updated_at: new Date() }
    ]]);
    const req = { params: { orderReference: 'HB-PROCESSED' }, session: { hotbando_user: { id: 10 } }, get: () => null };
    const res = response();

    await controller.checkStatus(req, res);

    expect(res.body).toEqual(expect.objectContaining({ success: true, status: 'completed' }));
    expect(db.execute).toHaveBeenCalledTimes(1);
    expect(clickpesa.queryPaymentStatus).not.toHaveBeenCalled();
  });

  test('confirm for a processed order is also served locally', async () => {
    db.execute.mockResolvedValueOnce([[
      { status: 'SUCCESS', processed: 1, purpose: 'package_purchase', user_id: 10,
        receipt_token_hash: null, extra_data: '{"package_id":4}' }
    ]]);
    const req = { params: { orderReference: 'HB-PROCESSED' }, session: { hotbando_user: { id: 10 } }, get: () => null };
    const res = response();

    await controller.confirmPayment(req, res);

    expect(res.body).toEqual(expect.objectContaining({ success: true, status: 'completed' }));
    expect(db.execute).toHaveBeenCalledTimes(1);
    expect(clickpesa.queryPaymentStatus).not.toHaveBeenCalled();
  });
});
