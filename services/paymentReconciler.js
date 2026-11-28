// Durable ClickPesa reconciliation. State and leases live in MySQL so PM2
// workers can coordinate, process different orders, and recover after restart.
const crypto = require('crypto');
const db = require('../config/database');
const clickpesa = require('../utils/clickpesa');
const logger = require('../utils/logger');
const { processAndActivate } = require('../controllers/clickpesaController');
const { recordProviderStatus } = require('../utils/paymentState');

const PAID_STATUSES = new Set(['SUCCESS', 'SETTLED', 'COMPLETED']);
const FAILED_STATUSES = new Set(['FAILED', 'CANCELLED', 'CANCELED', 'EXPIRED', 'REFUNDED']);
const ORDERS_PER_RUN = 10;
const MAX_ATTEMPTS = 12;
const LEASE_SECONDS = 180;
const BACKOFF_SECONDS = [30, 120, 600, 1800, 7200, 21600, 43200, 86400];

function unwrap(result) {
  const value = Array.isArray(result) ? result[0] : result;
  return value?.data && typeof value.data === 'object' ? value.data : (value || {});
}

function nextDelaySeconds(attempt) {
  return BACKOFF_SECONDS[Math.min(Math.max(attempt - 1, 0), BACKOFF_SECONDS.length - 1)];
}

async function enqueueExistingOrders() {
  await db.execute(`
    INSERT IGNORE INTO payment_reconciliation (order_reference, state, next_attempt_at)
    SELECT order_reference, 'pending', NOW()
      FROM clickpesa_transactions
     WHERE processed = 0
       AND purpose IN ('package_purchase','wallet_topup','reseller_topup','sponsor_deposit','application_fee')
       AND UPPER(COALESCE(status, '')) NOT IN ('FAILED','CANCELLED','CANCELED','EXPIRED','REFUNDED')
  `);
}

async function claimOrders(workerId) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(
      `UPDATE payment_reconciliation
          SET state = 'manual_review', locked_by = NULL, locked_until = NULL,
              next_attempt_at = NULL,
              last_error = COALESCE(last_error, 'Worker lease expired after maximum attempts')
        WHERE state = 'processing' AND locked_until < NOW() AND attempt_count >= ?`,
      [MAX_ATTEMPTS]
    );
    const [rows] = await conn.execute(`
      SELECT r.order_reference, r.attempt_count, t.status, t.clickpesa_response
        FROM payment_reconciliation r
        JOIN clickpesa_transactions t ON t.order_reference = r.order_reference
       WHERE r.state IN ('pending','processing')
         AND r.next_attempt_at <= NOW()
         AND (r.locked_until IS NULL OR r.locked_until < NOW())
         AND r.attempt_count < ${MAX_ATTEMPTS}
         AND t.processed = 0
       ORDER BY r.next_attempt_at, r.created_at
       LIMIT ${ORDERS_PER_RUN}
       FOR UPDATE SKIP LOCKED
    `);
    for (const row of rows) {
      await conn.execute(
        `UPDATE payment_reconciliation
            SET state = 'processing', attempt_count = attempt_count + 1,
                locked_by = ?, locked_until = DATE_ADD(NOW(), INTERVAL ${LEASE_SECONDS} SECOND),
                last_attempt_at = NOW()
          WHERE order_reference = ?`,
        [workerId, row.order_reference]
      );
    }
    await conn.commit();
    return rows;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function completeOrder(workerId, orderReference) {
  await db.execute(
    `UPDATE payment_reconciliation
        SET state = 'completed', locked_by = NULL, locked_until = NULL, last_error = NULL
      WHERE order_reference = ? AND locked_by = ?`,
    [orderReference, workerId]
  );
}

async function retryOrder(workerId, row, error) {
  const attempt = Number(row.attempt_count || 0) + 1;
  const message = String(error?.message || error || 'Unknown reconciliation error').slice(0, 2000);
  if (attempt >= MAX_ATTEMPTS) {
    await db.execute(
      `UPDATE payment_reconciliation
          SET state = 'manual_review', attempt_count = ?, next_attempt_at = NULL,
              locked_by = NULL, locked_until = NULL, last_error = ?
        WHERE order_reference = ? AND locked_by = ?`,
      [attempt, message, row.order_reference, workerId]
    );
    logger.error('ClickPesa order requires manual reconciliation review', {
      orderReference: row.order_reference, attempts: attempt, error: message
    });
    return;
  }
  const delay = /429/.test(message) ? 3600 : nextDelaySeconds(attempt);
  await db.execute(
    `UPDATE payment_reconciliation
        SET state = 'pending', attempt_count = ?, next_attempt_at = DATE_ADD(NOW(), INTERVAL ? SECOND),
            locked_by = NULL, locked_until = NULL, last_error = ?
      WHERE order_reference = ? AND locked_by = ?`,
    [attempt, delay, message, row.order_reference, workerId]
  );
  logger.warn('ClickPesa reconciliation attempt deferred', {
    orderReference: row.order_reference, attempt, nextAttemptInSeconds: delay, error: message
  });
}

async function processOrder(workerId, row) {
  const orderReference = row.order_reference;
  const storedStatus = String(row.status || '').toUpperCase();
  try {
    if (PAID_STATUSES.has(storedStatus)) {
      const storedResponse = typeof row.clickpesa_response === 'string'
        ? JSON.parse(row.clickpesa_response)
        : row.clickpesa_response;
      await processAndActivate(orderReference, storedResponse || null);
      await completeOrder(workerId, orderReference);
      logger.info('Payment fulfilled by reconciler from persisted provider confirmation', { orderReference });
      return true;
    }

    const raw = await clickpesa.queryPaymentStatus(orderReference);
    const data = unwrap(raw);
    const status = String(data.status || data.paymentStatus || '').toUpperCase();
    if (!status) throw new Error('ClickPesa status response did not contain a payment status');
    const state = await recordProviderStatus(
      db, orderReference, status, raw,
      data.paymentReference || data.providerRef || data.id || null
    );
    if (state.conflict) {
      await db.execute(
        `UPDATE payment_reconciliation
            SET state = 'manual_review', next_attempt_at = NULL, locked_by = NULL,
                locked_until = NULL, last_error = ?
          WHERE order_reference = ? AND locked_by = ?`,
        ['Provider returned a non-success status after a confirmed success', orderReference, workerId]
      );
      return false;
    }
    if (PAID_STATUSES.has(status)) {
      await processAndActivate(orderReference, data);
      await completeOrder(workerId, orderReference);
      logger.info('Payment fulfilled by reconciler', { orderReference, status });
      return true;
    }
    if (FAILED_STATUSES.has(status)) {
      await completeOrder(workerId, orderReference);
      return false;
    }
    throw new Error(`ClickPesa payment remains unresolved (${status})`);
  } catch (error) {
    await retryOrder(workerId, row, error);
    return false;
  }
}

async function reconcilePayments() {
  await enqueueExistingOrders();
  const workerId = crypto.randomUUID();
  const rows = await claimOrders(workerId);
  let fulfilled = 0;
  // Failures are isolated per order; a bad transaction never blocks the rest
  // of the claimed batch.
  for (const row of rows) {
    if (await processOrder(workerId, row)) fulfilled += 1;
  }
  return fulfilled;
}

module.exports = {
  reconcilePayments,
  _claimOrders: claimOrders,
  _nextDelaySeconds: nextDelaySeconds,
};
