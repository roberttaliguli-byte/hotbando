const db = require('../config/database');
const logger = require('../utils/logger');
const crypto = require('crypto');
const { extendUserPackage } = require('../utils/packageEntitlement');
const { recordRouterSplit } = require('./routerSplit');
const { createGiftGrant } = require('../utils/pendingGrants');
const { fulfillApplicationFee } = require('./applicationFulfillment');

async function notifyGiftRecipient(executor, recipientUserId, amount) {
  await executor.execute(
    `INSERT INTO notifications (user_id, notification_type, title, message, action_url, action_text, created_at)
     VALUES (?, 'success', 'Umepewa kifurushi', ?, '/hotspot/dashboard', 'Fungua dashboard', NOW())`,
    [recipientUserId, `Umepewa kifurushi chenye thamani ya TSh ${Number(amount).toLocaleString()}. Kitaanza kuhesabu ukiunganishwa WiFi ya HotBando.`]
  );
}

function normalizedPhone(value) {
  let phone = String(value || '').replace(/\D/g, '');
  if (phone.startsWith('0')) phone = `255${phone.slice(1)}`;
  return phone;
}

function validatePaymentEvidence(tx, orderReference, evidence, extra) {
  const successStatuses = new Set(['SUCCESS', 'SETTLED', 'COMPLETED']);
  if (String(tx.order_reference) !== String(orderReference)
      || String(evidence.providerOrderReference) !== String(orderReference)) {
    throw new Error('Payment order reference mismatch');
  }
  if (!successStatuses.has(String(evidence.providerStatus || '').toUpperCase())) {
    throw new Error('Payment provider has not confirmed success');
  }
  const orderAmount = Number(tx.amount);
  const paidAmount = Number(evidence.amount);
  const payerTotal = Number(extra.customer_total || orderAmount);
  if (!Number.isFinite(paidAmount) || ![orderAmount, payerTotal].some(expected => Math.abs(paidAmount - expected) <= 0.01)) {
    throw new Error('Amount mismatch');
  }
  const expectedCurrency = String(tx.currency || extra.currency || 'TZS').toUpperCase();
  if (String(evidence.currency || '').toUpperCase() !== expectedCurrency) {
    throw new Error('Currency mismatch');
  }
  const expectedPhone = normalizedPhone(tx.phone);
  const paidPhone = normalizedPhone(evidence.providerPhone);
  if (!expectedPhone || !paidPhone || expectedPhone !== paidPhone) {
    throw new Error('Payment customer identity mismatch');
  }
  return { orderAmount, expectedCurrency, customerPhone: expectedPhone };
}

async function recordPaymentLedger(executor, { tx, orderReference, providerRef, purpose, userId, extra, currency, customerPhone }) {
  const businessId = null; // No canonical business entity is defined in schema.sql.
  let partnerId = null;
  const hasOwnershipSnapshot = !!extra.ownership_snapshot
    && Object.prototype.hasOwnProperty.call(extra.ownership_snapshot, 'partner_id');
  if (hasOwnershipSnapshot) {
    partnerId = extra.ownership_snapshot.partner_id == null ? null : Number(extra.ownership_snapshot.partner_id);
  } else if (extra.router_id) {
    const [routers] = await executor.execute(
      `SELECT l.franchise_owner_id
       FROM mikrotiks m LEFT JOIN locations l ON l.id = m.location_id
       WHERE m.router_id = ? LIMIT 1`,
      [String(extra.router_id)]
    );
    if (routers.length) partnerId = routers[0].franchise_owner_id;
  }
  const [existing] = await executor.execute(
    `SELECT id, business_id, partner_id, customer_id, order_reference, clickpesa_transaction_id,
            type, amount, currency, status, provider, provider_ref, description, metadata
       FROM payment_ledger WHERE clickpesa_transaction_id = ? FOR UPDATE`,
    [tx.id]
  );
  if (!existing.length && tx.processed && extra.router_id && !hasOwnershipSnapshot) {
    throw new Error(`Cannot reconstruct ClickPesa transaction ${tx.id} without its historical router ownership snapshot`);
  }
  if (existing.length) {
    const ledger = existing[0];
    const expectedRef = providerRef || tx.clickpesa_id || null;
    let metadata = ledger.metadata;
    if (typeof metadata === 'string') {
      try { metadata = JSON.parse(metadata); } catch (_) { metadata = null; }
    }
    const recordedPhone = normalizedPhone(metadata?.customer_phone);
    if (String(ledger.order_reference) !== String(orderReference)
        || Number(ledger.clickpesa_transaction_id) !== Number(tx.id)
        || (ledger.business_id == null ? null : Number(ledger.business_id)) !== businessId
        || (hasOwnershipSnapshot
          && (ledger.partner_id == null ? null : Number(ledger.partner_id)) !== (partnerId == null ? null : Number(partnerId)))
        || (ledger.customer_id == null ? null : Number(ledger.customer_id)) !== (userId == null ? null : Number(userId))
        || String(ledger.type).toLowerCase() !== 'payment'
        || Math.abs(Number(ledger.amount) - Number(tx.amount)) > 0.01
        || String(ledger.currency).toUpperCase() !== String(currency).toUpperCase()
        || String(ledger.status).toLowerCase() !== 'completed'
        || String(ledger.provider).toLowerCase() !== 'clickpesa'
        || (ledger.provider_ref || null) !== expectedRef
        || String(ledger.description || '') !== String(purpose || '')
        || (userId == null && recordedPhone !== customerPhone)) {
      throw new Error(`Payment ledger conflict for ClickPesa transaction ${tx.id}`);
    }
    return ledger.id;
  }

  const [result] = await executor.execute(
    `INSERT INTO payment_ledger
       (business_id, partner_id, customer_id, order_reference, clickpesa_transaction_id,
        type, amount, currency, status, provider, provider_ref, description, metadata)
     VALUES (?, ?, ?, ?, ?, 'payment', ?, ?, 'completed', 'clickpesa', ?, ?, ?)`,
    [businessId, partnerId, userId, orderReference, tx.id, tx.amount, currency, providerRef || tx.clickpesa_id || null, purpose, JSON.stringify({ extra, customer_phone: customerPhone })]
  );
  return result.insertId;
}

// RouterOS auto-connect is best-effort and must never run inside an open DB
// transaction. When a router is unreachable the password-retry loop inside
// getRouterConnection can block for 20s+; holding a pooled connection (and
// FOR UPDATE row locks) for that long starves the pool and freezes the whole
// portal ("Inapakia taarifa..." forever). All router connects therefore run
// AFTER the surrounding transaction commits, with a hard time cap.
const ROUTER_CONNECT_TIMEOUT_MS = 12000;

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
    if (timer.unref) timer.unref();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function connectUserToRouterBestEffort({ mac, routerID, uptimeSeconds = 0, bytes = 0, preserveBytes = false, orderReference = null }) {
  if (!mac || !routerID) return false;
  try {
    const mikrotikService = require('../utils/mikrotik');
    const ok = await withTimeout(
      mikrotikService.addUserToRouter(mac, routerID, uptimeSeconds, bytes, preserveBytes),
      ROUTER_CONNECT_TIMEOUT_MS
    );
    if (ok) {
      logger.info('Auto-connected to router after fulfillment', { mac, router: routerID, uptimeSeconds, orderReference });
    } else {
      logger.warn('Auto-connect to router after fulfillment did not complete (router slow/unreachable)', { mac, router: routerID, orderReference });
    }
    return !!ok;
  } catch (routerErr) {
    logger.error('Auto-connect after payment fulfillment failed (non-critical)', { error: routerErr.message, mac, router: routerID, orderReference });
    return false;
  }
}

function generateVoucherCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const group = () => Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `HB-${group()}-${group()}-${group()}`;
}

async function activatePackage(userId, packageId, amount, extraData = {}, conn = null) {
  const executor = conn || db;
  if (!userId) throw new Error('Package purchase has no customer');
  if (!packageId) throw new Error('Package purchase has no package identifier');
  const [packages] = await executor.execute('SELECT * FROM packages WHERE id = ?', [packageId]);
  if (!packages.length) throw new Error(`Package ${packageId} does not exist`);
  const pkg = packages[0];
  const [users] = await executor.execute('SELECT * FROM users WHERE id = ? FOR UPDATE', [userId]);
  if (!users.length) throw new Error(`Customer ${userId} does not exist`);
  const user = users[0];
  const now = new Date();
  const { usageUntil: newUsageUntil } = await extendUserPackage(executor, userId, pkg);

  await executor.execute(
    'UPDATE users SET moneyspent = moneyspent + ?, updated_at = NOW() WHERE id = ?',
    [amount, userId]
  );
  await executor.execute(
    'INSERT INTO payments (user_id, package_id, amount, payment_method, status, activated, created_at) VALUES (?, ?, ?, "clickpesa", "completed", 1, NOW())',
    [userId, packageId, amount]
  );

  // The router auto-connect info is RETURNED, not executed: the caller must
  // run it only after the surrounding transaction commits (see
  // connectUserToRouterBestEffort / fulfillOrder).
  const mac = extraData.mac_address || user.mac_address;
  const routerID = extraData.router_id || user.last_router_id;
  const connect = (mac && routerID)
    ? {
        mac,
        routerID,
        uptimeSeconds: Math.max(0, (newUsageUntil.getTime() - now.getTime()) / 1000),
        bytes: 0
      }
    : null;
  return { connect };
}

async function creditWallet(userId, amount, orderReference, description, executor) {
  const [users] = await executor.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);
  if (!users.length) throw new Error(`Payment wallet owner ${userId} does not exist`);
  // A wallet is created on first deposit; locking the row serializes concurrent credits.
  await executor.execute(
    'INSERT INTO wallets (user_id, balance, total_deposited) VALUES (?, 0, 0) ON DUPLICATE KEY UPDATE user_id = VALUES(user_id)',
    [userId]
  );
  const [walletRows] = await executor.execute('SELECT id, balance FROM wallets WHERE user_id = ? FOR UPDATE', [userId]);
  if (!walletRows.length) throw new Error(`Wallet could not be created for user ${userId}`);
  const wallet = walletRows[0];
  const before = Number(wallet.balance || 0);
  const credit = Number(amount);
  const after = before + credit;
  await executor.execute(
    'UPDATE wallets SET balance = ?, total_deposited = total_deposited + ?, updated_at = NOW() WHERE id = ?',
    [after, credit, wallet.id]
  );
  await executor.execute(
    `INSERT INTO transactions (wallet_id, user_id, transaction_type, amount, balance_before, balance_after, currency, reference_type, description, status, processed_at, payment_method, payment_reference, created_at)
     VALUES (?, ?, 'deposit', ?, ?, ?, 'TZS', 'payment', ?, 'completed', NOW(), 'system', ?, NOW())`,
    [wallet.id, userId, credit, before, after, description, orderReference]
  );
}

async function fulfillClickPesaPayment({ orderReference, amount, currency, providerRef, providerStatus, providerOrderReference, providerPhone }, conn) {
  const executor = conn || db;
  // Find transaction
  const [txRows] = await executor.execute('SELECT * FROM clickpesa_transactions WHERE order_reference = ? FOR UPDATE', [orderReference]);
  if (!txRows.length) {
    throw new Error('Order not found');
  }
  const tx = txRows[0];
  const purpose = tx.purpose;
  const userId = tx.user_id;
  const extra = tx.extra_data ? (typeof tx.extra_data === 'string' ? JSON.parse(tx.extra_data) : tx.extra_data) : {};
  const { expectedCurrency, customerPhone } = validatePaymentEvidence(tx, orderReference, {
    providerStatus, amount, currency, providerOrderReference, providerPhone
  }, extra);
  const supportedPurposes = new Set(['package_purchase', 'wallet_topup', 'reseller_topup', 'sponsor_deposit', 'application_fee']);
  if (!supportedPurposes.has(String(purpose || '').toLowerCase())) {
    throw new Error(`Unsupported ClickPesa payment purpose: ${purpose || '(missing)'}`);
  }
  if (tx.processed) {
    if (!['SUCCESS', 'SETTLED', 'COMPLETED'].includes(String(tx.status || '').toUpperCase())) {
      throw new Error(`Processed ClickPesa transaction ${tx.id} has a non-success status`);
    }
    await recordPaymentLedger(executor, {
      tx, orderReference, providerRef, purpose, userId, extra, currency: expectedCurrency, customerPhone
    });
    return { alreadyProcessed: true };
  }

  // Provider fees are a payer total; the ledger/package amount remains the
  // order amount stored when checkout began.
  const orderAmount = Number(tx.amount);
  const orderCurrency = expectedCurrency;

  let result = {};

  if (purpose === 'wallet_topup' && userId) {
    await creditWallet(userId, tx.amount, orderReference, 'Wallet top-up via ClickPesa', executor);
    result = { message: 'Salio limeongezwa!' };
  } else if (purpose === 'package_purchase' && userId) {
    const packageId = extra.package_id;
    const isGift = extra.gift;
    if (!packageId) throw new Error('Package purchase has no package identifier');
    if (isGift && extra.recipient_user_id) {
      const [recipients] = await executor.execute(
        "SELECT id FROM users WHERE id = ? AND role = 'customer' AND is_active = 1 FOR UPDATE",
        [extra.recipient_user_id]
      );
      if (!recipients.length) throw new Error(`Gift recipient ${extra.recipient_user_id} does not exist or is inactive`);
      const [packages] = await executor.execute('SELECT id FROM packages WHERE id = ?', [packageId]);
      if (!packages.length) throw new Error(`Package ${packageId} does not exist`);
      await createGiftGrant(executor, extra.recipient_user_id, packageId, orderReference, tx.phone || null);
      await notifyGiftRecipient(executor, extra.recipient_user_id, tx.amount);
      result = { gifted: true, message: 'Kifurushi kimetumwa kwa mpokeaji. Kitaanza kuhesabu mara atakapounganishwa WiFi ya HotBando.' };
    } else if (isGift) {
      const [packages] = await executor.execute('SELECT id FROM packages WHERE id = ?', [packageId]);
      if (!packages.length) throw new Error(`Package ${packageId} does not exist`);
      const voucherCode = generateVoucherCode();
      const expiresAt = new Date(Date.now() + 30 * 24 * 3600 * 1000);
      await executor.execute(
        `INSERT INTO vouchers
           (voucher_code, package_id, price, is_used, expires_at, recipient_phone, purchased_by_phone, payment_order_reference, created_at)
         VALUES (?, ?, ?, 0, ?, ?, ?, ?, NOW())`,
        [voucherCode, packageId, tx.amount, expiresAt, extra.recipient_phone || null, tx.phone || null, orderReference]
      );
      extra.voucher_code = voucherCode;
      await executor.execute('UPDATE clickpesa_transactions SET extra_data = ? WHERE order_reference = ?',
        [JSON.stringify(extra), orderReference]);
      result = { voucher: voucherCode, message: 'Voucher imegeneratiwa!' };
    } else if (packageId) {
      const activation = await activatePackage(userId, packageId, tx.amount, extra, executor);
      if (activation && activation.connect) {
        result.__connect = activation.connect;
      }
      result = { ...result, activated: true, message: 'Kifurushi chako kimewashwa. Unganisha tena au refresh Wi-Fi ili kuanza kutumia.' };
    }
    if (!result.activated && !result.gifted && !result.voucher) {
      throw new Error('Package purchase did not produce an activation, gift grant, or voucher');
    }
  } else if (purpose === 'package_purchase' && extra.gift && !userId && extra.recipient_user_id && extra.package_id) {
    const [recipients] = await executor.execute(
      "SELECT id FROM users WHERE id = ? AND role = 'customer' AND is_active = 1 FOR UPDATE",
      [extra.recipient_user_id]
    );
    if (!recipients.length) throw new Error(`Gift recipient ${extra.recipient_user_id} does not exist or is inactive`);
    const [packages] = await executor.execute('SELECT id FROM packages WHERE id = ?', [extra.package_id]);
    if (!packages.length) throw new Error(`Package ${extra.package_id} does not exist`);
    await createGiftGrant(executor, extra.recipient_user_id, extra.package_id, orderReference, tx.phone || null);
    await notifyGiftRecipient(executor, extra.recipient_user_id, tx.amount);
    result = { gifted: true, message: 'Kifurushi kimetumwa kwa mpokeaji. Kitaanza kuhesabu mara atakapounganishwa WiFi ya HotBando.' };
  } else if (purpose === 'package_purchase' && extra.gift && !userId) {
    const packageId = extra.package_id;
    if (!packageId) throw new Error('Voucher purchase has no package');
    const [packages] = await executor.execute('SELECT id FROM packages WHERE id = ?', [packageId]);
    if (!packages.length) throw new Error(`Package ${packageId} does not exist`);
    const voucherCode = generateVoucherCode();
    const expiresAt = new Date(Date.now() + 30 * 24 * 3600 * 1000);
    await executor.execute(
      `INSERT INTO vouchers
         (voucher_code, package_id, price, is_used, expires_at, recipient_phone, purchased_by_phone, payment_order_reference, created_at)
       VALUES (?, ?, ?, 0, ?, ?, ?, ?, NOW())`,
      [voucherCode, packageId, tx.amount, expiresAt, extra.recipient_phone || null, tx.phone || null, orderReference]
    );
    extra.voucher_code = voucherCode;
    await executor.execute('UPDATE clickpesa_transactions SET extra_data = ? WHERE order_reference = ?',
      [JSON.stringify(extra), orderReference]);
    result = { voucher: voucherCode, message: 'Voucher imegeneratiwa!' };
  } else if (purpose === 'reseller_topup' && userId) {
    await creditWallet(userId, tx.amount, orderReference, 'Reseller wallet top-up via ClickPesa', executor);
    result = { message: 'Salio la wallet limeongezwa!' };
  } else if (purpose === 'sponsor_deposit' && userId) {
    await creditWallet(userId, tx.amount, orderReference, 'Sponsor deposit via ClickPesa', executor);
    result = { message: 'Fedha zimeongezwa kwenye wallet!' };
  } else if (purpose === 'application_fee') {
    result = await fulfillApplicationFee(executor, orderReference, extra);
  } else {
    throw new Error(`ClickPesa payment purpose ${purpose} is missing its required customer or fulfillment data`);
  }

  // Update transaction
  await executor.execute('UPDATE clickpesa_transactions SET status = ?, processed = 1, clickpesa_id = COALESCE(?, clickpesa_id) WHERE order_reference = ?',
    ['SUCCESS', providerRef || null, orderReference]);
  await executor.execute(
    `UPDATE payment_reconciliation
        SET state = 'completed', locked_by = NULL, locked_until = NULL, last_error = NULL
      WHERE order_reference = ?`,
    [orderReference]
  );

  // Keep fulfillment and its auditable financial record atomic. A failed
  // ledger insert must abort the enclosing transaction and permit retry.
  await recordPaymentLedger(executor, {
    tx, orderReference, providerRef, purpose, userId, extra, currency: orderCurrency, customerPhone
  });

  if (userId) {
    const isGift = purpose === 'package_purchase' && !!extra.gift;
    const title = result.gifted ? 'Zawadi imetumwa' : isGift ? 'Vocha yako iko tayari' : 'Malipo yamefanikiwa';
    const details = result.gifted
      ? `Malipo ya TSh ${orderAmount.toLocaleString()} yamepokelewa. ${result.message}`
      : result.voucher
      ? `Malipo ya TSh ${orderAmount.toLocaleString()} yamepokelewa. Vocha yako: ${result.voucher}`
      : purpose === 'package_purchase'
        ? `Malipo ya TSh ${orderAmount.toLocaleString()} yamepokelewa na kifurushi kimewashwa.`
        : `Malipo ya TSh ${orderAmount.toLocaleString()} yamepokelewa na fedha zimeongezwa kwenye wallet yako.`;
    await executor.execute(
      `INSERT INTO notifications (user_id, notification_type, title, message, action_url, action_text, created_at)
       VALUES (?, 'success', ?, ?, ?, ?, NOW())`,
      [userId, title, details, isGift ? '/hotspot/subscribe' : '/hotspot/dashboard', isGift ? 'Tazama vocha' : 'Fungua dashboard']
    );
  }

  // Commission, financing repayment and payment fulfillment commit together.
  // Any failure rolls back the order so the reconciler/webhook can retry.
  const split = await recordRouterSplit(executor, conn, {
    orderReference, purpose, routerId: extra.router_id, amount: tx.amount, currency: orderCurrency, customerId: userId,
    ownershipSnapshot: extra.ownership_snapshot
  });
  if (split && split.recorded) {
    logger.info('Router split recorded', { orderReference, router: extra.router_id, hq: split.hq, reseller: split.reseller });
  }

  // Gift purchases carry their voucher code for display to the buyer.
  if (result.voucher) {
    try {
      const [stored] = await executor.execute(
        'SELECT extra_data FROM clickpesa_transactions WHERE order_reference = ?',
        [orderReference]
      );
      const storedExtra = stored.length && stored[0].extra_data
        ? (typeof stored[0].extra_data === 'string' ? JSON.parse(stored[0].extra_data) : stored[0].extra_data)
        : {};
      if (storedExtra.voucher_code) result.voucher = storedExtra.voucher_code;
    } catch (e) { /* keep the in-memory voucher */ }
  }

  return result;
}

// Fulfill an order in its own transaction, then connect the customer's device
// to the router AFTER the commit. This is the safe entry point for callers
// that do not manage their own transaction (reconciler, dashboard fallback).
async function fulfillOrder(orderReference, evidence = {}) {
  const conn = await db.getConnection();
  let result;
  let connect = null;
  try {
    await conn.beginTransaction();
    result = await fulfillClickPesaPayment({ orderReference, ...evidence }, conn);
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    conn.release();
    throw error;
  }
  conn.release();

  if (result && result.__connect) {
    connect = result.__connect;
    delete result.__connect;
    connect.orderReference = orderReference;
    // Fire-and-forget with a hard cap: a slow router must never stall the
    // HTTP response or the next DB operation.
    setImmediate(() => { connectUserToRouterBestEffort(connect); });
  }
  return result;
}

module.exports = {
  activatePackage,
  fulfillClickPesaPayment,
  fulfillOrder,
  connectUserToRouterBestEffort
};
