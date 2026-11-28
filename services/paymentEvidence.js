'use strict';

const clickpesa = require('../utils/clickpesa');

function unwrap(value) {
  let result = Array.isArray(value) ? value[0] : value;
  if (result && result.data && typeof result.data === 'object') result = result.data;
  return result || {};
}

function readEvidence(data, orderReference) {
  const status = String(data.status || data.paymentStatus || '').toUpperCase();
  const amount = data.collectedAmount ?? data.paidAmount ?? data.totalAmount ?? data.amount;
  const currency = data.collectedCurrency || data.currency;
  const phone = data.phoneNumber || data.payerPhoneNumber || data.customerPhoneNumber || data.phone;
  const providerOrderReference = data.orderReference || data.order_reference || data.merchantReference || null;
  const providerRef = data.paymentReference || data.providerRef || data.providerReference || data.transactionId || data.id || null;
  return { status, amount, currency, phone, providerOrderReference, providerRef };
}

async function resolvePaymentEvidence(orderReference, initialData) {
  let data = unwrap(initialData);
  let evidence = readEvidence(data, orderReference);
  if (!evidence.status || evidence.amount == null || !evidence.currency || !evidence.phone) {
    const queried = unwrap(await clickpesa.queryPaymentStatus(orderReference));
    data = { ...data, ...queried };
    evidence = readEvidence(data, orderReference);
  }
  if (!['SUCCESS', 'SETTLED', 'COMPLETED'].includes(evidence.status)) {
    throw new Error('ClickPesa transaction is not confirmed successful');
  }
  if (!Number.isFinite(Number(evidence.amount)) || Number(evidence.amount) <= 0) {
    throw new Error('ClickPesa transaction has no valid settled amount');
  }
  if (!evidence.providerOrderReference || String(evidence.providerOrderReference) !== String(orderReference)) {
    throw new Error('ClickPesa order reference mismatch');
  }
  if (typeof evidence.currency !== 'string' || !evidence.currency.trim()) {
    throw new Error('ClickPesa transaction has no settled currency');
  }
  if (typeof evidence.phone !== 'string' || !evidence.phone.trim()) {
    throw new Error('ClickPesa transaction has no payer identity');
  }
  return {
    providerStatus: evidence.status,
    amount: Number(evidence.amount),
    currency: evidence.currency.trim().toUpperCase(),
    providerPhone: evidence.phone,
    providerOrderReference: String(evidence.providerOrderReference),
    providerRef: evidence.providerRef
  };
}

module.exports = { resolvePaymentEvidence, unwrap };
