'use strict';

const logger = require('./logger');
const PAID = new Set(['SUCCESS', 'SETTLED', 'COMPLETED']);

async function recordProviderStatus(executor, orderReference, status, providerResponse, providerRef = null) {
  const observed = String(status || '').toUpperCase();
  if (!observed) throw new Error('Provider payment status is missing');
  await executor.execute(
    `UPDATE clickpesa_transactions
        SET clickpesa_response = CASE
              WHEN UPPER(COALESCE(status, '')) IN ('SUCCESS','SETTLED','COMPLETED')
                   AND UPPER(?) NOT IN ('SUCCESS','SETTLED','COMPLETED') THEN clickpesa_response
              ELSE ? END,
            clickpesa_id = CASE
              WHEN UPPER(COALESCE(status, '')) IN ('SUCCESS','SETTLED','COMPLETED')
                   AND UPPER(?) NOT IN ('SUCCESS','SETTLED','COMPLETED') THEN clickpesa_id
              ELSE COALESCE(?, clickpesa_id) END,
            status = CASE
              WHEN UPPER(COALESCE(status, '')) IN ('SUCCESS','SETTLED','COMPLETED')
                   AND UPPER(?) NOT IN ('SUCCESS','SETTLED','COMPLETED') THEN status
              ELSE ? END
      WHERE order_reference = ?`,
    [observed, JSON.stringify(providerResponse ?? {}), observed, providerRef, observed, observed, orderReference]
  );
  const [rows] = await executor.execute(
    'SELECT status, processed FROM clickpesa_transactions WHERE order_reference = ?',
    [orderReference]
  );
  const persisted = String(rows[0]?.status || '').toUpperCase();
  if (PAID.has(persisted) && !PAID.has(observed)) {
    const conflict = {
      orderReference,
      storedStatus: persisted,
      observedStatus: observed,
      providerRef: providerRef || null,
      response: providerResponse ?? {}
    };
    await executor.execute(
      `INSERT IGNORE INTO payment_events
         (provider, event_type, provider_ref, order_reference, raw_payload, status, error_message)
       VALUES ('clickpesa', 'STATUS_CONFLICT', ?, ?, ?, 'manual_review', ?)` ,
      [providerRef || null, orderReference, JSON.stringify(conflict), `Paid transaction later reported ${observed}`]
    );
    logger.error('ClickPesa status conflict retained for manual review', {
      orderReference, storedStatus: persisted, observedStatus: observed
    });
    return { applied: false, conflict: true, status: persisted };
  }
  return { applied: true, conflict: false, status: persisted || observed };
}

module.exports = { recordProviderStatus };
