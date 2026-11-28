jest.mock('../utils/clickpesa', () => ({ queryPaymentStatus: jest.fn() }));

const clickpesa = require('../utils/clickpesa');
const { resolvePaymentEvidence } = require('../services/paymentEvidence');

describe('ClickPesa fulfillment evidence', () => {
  beforeEach(() => clickpesa.queryPaymentStatus.mockReset());

  test('accepts complete signed/provider evidence with the exact order reference', async () => {
    await expect(resolvePaymentEvidence('HB-1', {
      status: 'SETTLED', amount: '500.00', currency: 'TZS', phoneNumber: '255712345678', orderReference: 'HB-1', id: 'P-1'
    })).resolves.toEqual({
      providerStatus: 'SETTLED', amount: 500, currency: 'TZS', providerPhone: '255712345678',
      providerOrderReference: 'HB-1', providerRef: 'P-1'
    });
    expect(clickpesa.queryPaymentStatus).not.toHaveBeenCalled();
  });

  test('queries ClickPesa to fill missing payer identity before allowing fulfillment', async () => {
    clickpesa.queryPaymentStatus.mockResolvedValue({
      status: 'SUCCESS', amount: '500', currency: 'TZS', phoneNumber: '255712345678', orderReference: 'HB-2'
    });

    const result = await resolvePaymentEvidence('HB-2', { status: 'SUCCESS', amount: 500 });
    expect(result.providerPhone).toBe('255712345678');
    expect(clickpesa.queryPaymentStatus).toHaveBeenCalledWith('HB-2');
  });

  test('rejects wrong references, failed status and missing payment identity', async () => {
    await expect(resolvePaymentEvidence('HB-3', {
      status: 'SUCCESS', amount: 500, currency: 'TZS', phoneNumber: '255712345678', orderReference: 'OTHER'
    })).rejects.toThrow('order reference mismatch');

    await expect(resolvePaymentEvidence('HB-3', {
      status: 'SUCCESS', amount: 500, currency: 'TZS', phoneNumber: '255712345678'
    })).rejects.toThrow('order reference mismatch');

    await expect(resolvePaymentEvidence('HB-3', {
      status: 'PENDING', amount: 500, currency: 'TZS', phoneNumber: '255712345678'
    })).rejects.toThrow('not confirmed successful');

    clickpesa.queryPaymentStatus.mockResolvedValue({ status: 'SUCCESS', amount: 500, currency: 'TZS', orderReference: 'HB-3' });
    await expect(resolvePaymentEvidence('HB-3', null)).rejects.toThrow('no payer identity');
  });
});
