const clickpesa = require('../utils/clickpesa');
const db = require('../config/database');
const logger = require('../utils/logger');
const crypto = require('crypto');
const { findCustomerByPhone } = require('../utils/pendingGrants');
const { resolvePaymentEvidence } = require('../services/paymentEvidence');
const { recordProviderStatus } = require('../utils/paymentState');
const { parseClickPesaWebhookPayload } = require('../utils/parseClickPesaWebhookPayload');

function generateOrderRef(prefix = 'HB') {
  const suffix = crypto.randomBytes(4).readUInt32BE(0) % (36 ** 4);
  return prefix + Date.now().toString(36).toUpperCase() + suffix.toString(36).toUpperCase().padStart(4, '0');
}

function generateReceiptToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function hashReceiptToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function ownsPayment(req, tx) {
  const customer = req.session?.hotbando_user
    || (req.session?.user?.role === 'customer' ? req.session.user : null);
  if (customer?.id && Number(customer.id) === Number(tx.user_id)) return true;

  const suppliedToken = req.get('x-receipt-token')
    || (String(req.get('authorization') || '').match(/^Bearer\s+(.+)$/i)?.[1]);
  if (!suppliedToken || !tx.receipt_token_hash) return false;
  const suppliedHash = Buffer.from(hashReceiptToken(suppliedToken), 'hex');
  const storedHash = Buffer.from(String(tx.receipt_token_hash), 'hex');
  return suppliedHash.length === storedHash.length && crypto.timingSafeEqual(suppliedHash, storedHash);
}

function notFound(res) {
  return res.status(404).json({ error: 'Malipo hayajapatikana' });
}

function generateVoucherCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const group = () => Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `HB-${group()}-${group()}-${group()}`;
}

function currentPaymentUser(req) {
  return req.session?.hotbando_user || req.session?.user || req.session?.admin_user || req.session?.partner;
}

function normalizeTanzanianPhone(input) {
  let phone = String(input || '').replace(/\D/g, '');
  if (phone.startsWith('0')) phone = `255${phone.slice(1)}`;
  if (!phone.startsWith('255') || phone.length !== 12) return null;
  return phone;
}

function normalizeProvider(value) {
  const provider = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (['VODACOM', 'MPESA', 'MPESATZ', 'SAFARICOM'].includes(provider)) return 'MPESA';
  if (['TIGO', 'YAS', 'MIXX', 'MIXXBYYAS', 'TIGOPESA'].includes(provider)) return 'TIGOPESA';
  if (['AIRTEL', 'AIRTELMONEY'].includes(provider)) return 'AIRTELMONEY';
  if (['HALOTEL', 'HALOPESA'].includes(provider)) return 'HALOPESA';
  return provider;
}

function formatFeeQuote(preview, amount) {
  const response = preview?.data && typeof preview.data === 'object' ? preview.data : preview;
  const methods = Array.isArray(response?.activeMethods) ? response.activeMethods : [];
  const senderProvider = normalizeProvider(response?.sender?.accountProvider || response?.sender?.provider || response?.accountProvider);
  const available = methods.filter(method => ['AVAILABLE', 'ACTIVE', 'ENABLED'].includes(String(method.status || '').toUpperCase()));
  const selected = available.find(method => normalizeProvider(method.name || method.provider) === senderProvider)
    || (available.length === 1 ? available[0] : null);
  if (!selected) {
    logger.warn('ClickPesa could not match a mobile money method', {
      senderProvider: senderProvider || 'unknown',
      availableMethods: available.map(method => method.name || method.provider || 'unknown'),
    });
    throw new Error(available.length
      ? 'ClickPesa imeshindwa kutambua mtandao wa namba hii. Hakikisha umeweka namba ya simu ya mobile money inayotumika Tanzania, kisha ujaribu tena.'
      : 'ClickPesa haijaonyesha njia ya malipo inayopatikana kwa sasa. Hakikisha namba inatumika na ujaribu tena baada ya muda mfupi.');
  }
  const fee = Number(selected.fee || 0);
  return {
    amount: Number(amount),
    fee,
    total: Number(amount) + fee,
    channel: selected.name || preview?.sender?.accountProvider || null,
  };
}

async function getPackageAmount(packageId) {
  if (!packageId) return null;
  const [rows] = await db.execute('SELECT id, price FROM packages WHERE id = ? AND is_active = 1', [packageId]);
  return rows.length ? Number(rows[0].price) : null;
}

async function snapshotRouterOwnership(routerId) {
  if (!routerId) return null;
  const [assignments] = await db.execute(
    `SELECT id, reseller_user_id, commission_percent
       FROM router_assignments
      WHERE router_id = ? AND unassigned_at IS NULL
      ORDER BY assigned_at DESC, id DESC LIMIT 1`,
    [String(routerId)]
  );
  const [locations] = await db.execute(
    `SELECT l.franchise_owner_id AS partner_id
       FROM mikrotiks m LEFT JOIN locations l ON l.id = m.location_id
      WHERE m.router_id = ? LIMIT 1`,
    [String(routerId)]
  );
  const assignment = assignments[0] || null;
  return {
    captured_at: new Date().toISOString(),
    assignment_id: assignment?.id ?? null,
    reseller_user_id: assignment?.reseller_user_id ?? null,
    commission_percent: assignment ? Number(assignment.commission_percent) : 100,
    partner_id: locations[0]?.partner_id ?? null,
  };
}

exports.previewPayment = async (req, res) => {
  try {
    const { purpose, package_id, amount: requestedAmount } = req.body;
    const allowedPurposes = new Set(['package_purchase', 'wallet_topup', 'reseller_topup', 'sponsor_deposit']);
    if (!allowedPurposes.has(String(purpose || '').toLowerCase())) {
      return res.status(400).json({ error: `Aina ya malipo haitumiki: ${purpose || 'haijawekwa'}` });
    }
    const user = currentPaymentUser(req);
    if (purpose === 'package_purchase' && !user && !req.body.gift) {
      return res.status(401).json({ error: 'Ingia kwanza ili kununua kifurushi.' });
    }
    const phone = normalizeTanzanianPhone(req.body.phoneNumber || req.body.phone_number);
    if (!phone) return res.status(400).json({ error: 'Namba ya simu si sahihi.' });

    let amount = Number(requestedAmount);
    if (purpose === 'package_purchase') {
      amount = await getPackageAmount(package_id);
      if (!amount) return res.status(400).json({ error: 'Kifurushi hakipo au hakitumiki.' });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'Kiasi cha malipo si sahihi.' });
    }

    const orderReference = generateOrderRef();
    const preview = await clickpesa.previewUSSDPush({ amount, phoneNumber: phone, orderReference });
    const quote = formatFeeQuote(preview, amount);
    return res.json({ success: true, ...quote, currency: 'TZS' });
  } catch (error) {
    logger.error('ClickPesa fee preview error', { error: error.response?.data?.message || error.message });
    return res.status(502).json({ error: error.response?.data?.message || error.message || 'Imeshindikana kukokotoa ada ya malipo.' });
  }
};

exports.initiatePayment = async (req, res) => {
  try {
    const { phoneNumber, purpose, package_id, gift, recipient_phone } = req.body;
    const user = currentPaymentUser(req);
    const purposeFinal = purpose || '';
    const allowedPurposes = new Set(['package_purchase', 'wallet_topup', 'reseller_topup', 'sponsor_deposit']);
    if (!allowedPurposes.has(String(purposeFinal).toLowerCase())) {
      return res.status(400).json({ error: `Aina ya malipo haitumiki: ${purposeFinal || 'haijawekwa'}` });
    }

    if (!phoneNumber) {
      return res.status(400).json({ error: 'Namba ya simu inahitajika' });
    }

    // Require login for package purchases
    if (purpose === 'package_purchase' && !user && !gift) {
      return res.status(401).json({ error: 'Please log in first to buy a package.' });
    }

    const phone = normalizeTanzanianPhone(phoneNumber);
    if (!phone) return res.status(400).json({ error: 'Namba ya simu si sahihi.' });
    const recipientPhone = gift ? normalizeTanzanianPhone(recipient_phone) : null;
    if (gift && !recipientPhone) return res.status(400).json({ error: 'Weka namba sahihi ya mpokeaji wa voucher.' });
    let recipientUserId = null;
    if (gift) {
      const recipient = await findCustomerByPhone(db, recipientPhone);
      // Registered recipients receive an order-linked package grant. A phone
      // that is not registered receives a redeemable voucher after payment.
      recipientUserId = recipient?.id || null;
    }
    const orderReference = generateOrderRef();
    const receiptToken = generateReceiptToken();
    const receiptTokenHash = hashReceiptToken(receiptToken);

    // Server-side amount validation: amount must match the package price from DB
    let amount = req.body.amount;
    if (purposeFinal === 'package_purchase' && !package_id) {
      return res.status(400).json({ error: 'Chagua kifurushi kabla ya kuendelea.' });
    }

    if (purposeFinal === 'package_purchase' && package_id) {
      const [pkgs] = await db.execute('SELECT id, price, duration_hours, name FROM packages WHERE id = ? AND is_active = 1', [package_id]);
      if (!pkgs.length) {
        return res.status(400).json({ error: 'Kifurushi hakipo' });
      }
      const pkg = pkgs[0];
      // Always use server-side price — ignore client-supplied amount
      amount = Number(pkg.price);
    } else if (!amount || amount <= 0) {
      return res.status(400).json({ error: 'Amount inahitajika' });
    }

    const preview = await clickpesa.previewUSSDPush({ amount, phoneNumber: phone, orderReference });
    const feeQuote = formatFeeQuote(preview, amount);
    if (req.body.expectedTotal !== undefined && req.body.expectedTotal !== null
      && Math.abs(Number(req.body.expectedTotal) - feeQuote.total) > 0.01) {
      return res.status(409).json({
        error: 'Ada ya malipo imebadilika. Tafadhali kagua jumla mpya kabla ya kuendelea.',
        quote: { ...feeQuote, currency: 'TZS' },
      });
    }

    const routerId = user?.last_router_id || req.session?.routerID || null;
    const extraData = {
      package_id: package_id || null,
      package_name: null,
      package_duration_hours: null,
      gift: !!gift,
      recipient_phone: recipientPhone,
      recipient_user_id: recipientUserId,
      mac_address: user?.mac_address || req.session?.mac || null,
      router_id: routerId,
      ownership_snapshot: await snapshotRouterOwnership(routerId),
      provider_fee: feeQuote?.fee ?? null,
      customer_total: feeQuote?.total ?? null,
      fee_channel: feeQuote?.channel ?? null,
    };

    // Store package details in extra_data for activation reference
    if (package_id) {
      const [pkgs] = await db.execute('SELECT name, duration_hours FROM packages WHERE id = ?', [package_id]);
      if (pkgs.length) {
        extraData.package_name = pkgs[0].name;
        extraData.package_duration_hours = pkgs[0].duration_hours;
      }
    }

    await db.execute(
      'INSERT INTO clickpesa_transactions (order_reference, user_id, receipt_token_hash, amount, phone, purpose, status, extra_data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [orderReference, user?.id || null, receiptTokenHash, amount, phone, purposeFinal, 'PENDING', JSON.stringify(extraData)]
    );
    await db.execute(
      `INSERT IGNORE INTO payment_reconciliation (order_reference, state, next_attempt_at)
       VALUES (?, 'pending', DATE_ADD(NOW(), INTERVAL 30 SECOND))`,
      [orderReference]
    );

    const result = await clickpesa.initiateUSSDPush({
      amount,
      phoneNumber: phone,
      orderReference,
    });

    if (result.status === 'FAILED') {
      await db.execute('UPDATE clickpesa_transactions SET status = ?, clickpesa_response = ? WHERE order_reference = ?',
        ['FAILED', JSON.stringify(result), orderReference]);
      await db.execute(
        `UPDATE payment_reconciliation SET state = 'completed', next_attempt_at = NULL,
            locked_by = NULL, locked_until = NULL WHERE order_reference = ?`,
        [orderReference]
      );
      return res.status(400).json({ error: result.message || 'Malipo yameshindikana' });
    }

    await db.execute('UPDATE clickpesa_transactions SET status = ?, channel = ?, clickpesa_id = ?, clickpesa_response = ? WHERE order_reference = ?',
      [result.status || 'PROCESSING', result.channel || null, result.id || null, JSON.stringify(result), orderReference]);

    res.json({
      success: true,
      orderReference,
      receiptToken,
      status: result.status,
      channel: result.channel,
      amount: Number(amount),
      providerFee: feeQuote?.fee ?? null,
      customerTotal: feeQuote?.total ?? null,
      message: 'Tafadhali angalia simu yako na weka PIN yako kukamilisha malipo',
    });
  } catch (error) {
    logger.error('ClickPesa initiate payment error', { error: error.message });
    const status = error.response?.status;
    const message = error.response?.data?.message || error.message;
    if (status === 409) {
      return res.status(409).json({ error: 'Reference tayari imetumika. Tafadhali jaribu tena.' });
    }
    res.status(500).json({ error: message || 'Malipo yameshindikana' });
  }
};

exports.checkStatus = async (req, res) => {
  try {
    const { orderReference } = req.params;
    if (!orderReference) return notFound(res);

    const [orders] = await db.execute(
      'SELECT status, processed, purpose, user_id, receipt_token_hash, extra_data, updated_at FROM clickpesa_transactions WHERE order_reference = ?',
      [orderReference]
    );
    if (!orders.length) return notFound(res);
    const tx = orders[0];
    if (!ownsPayment(req, tx)) return notFound(res);
    const storedStatus = String(tx.status || '').toUpperCase();
    if (tx.processed) {
      // `processed` is the committed fulfillment marker. Serve this durable
      // local state directly; status polling must not contact ClickPesa or
      // reactivate an expired entitlement.
      const extra = tx.extra_data ? (typeof tx.extra_data === 'string' ? JSON.parse(tx.extra_data) : tx.extra_data) : {};
      return res.json({
        success: true,
        status: 'completed',
        ...(extra.voucher_code ? { voucher: extra.voucher_code } : {}),
        ...(extra.voucher_code ? { message: 'Malipo yamekamilika. Voucher yako iko tayari.' } : { message: 'Malipo yamekamilika!' }),
      });
    }
    if (['SUCCESS', 'SETTLED', 'COMPLETED'].includes(storedStatus)) {
      const activationResult = await processAndActivate(orderReference);
      return res.json({ success: true, status: 'completed', activated: true, ...activationResult });
    }
    const ageMs = Date.now() - new Date(tx.updated_at).getTime();
    if (ageMs >= 0 && ageMs < 60000) {
      return res.json({ success: true, status: storedStatus || 'PROCESSING' });
    }

    const result = await clickpesa.queryPaymentStatus(orderReference);
    const paymentData = Array.isArray(result) ? result[0] : result;
    const newStatus = paymentData?.status || 'UNKNOWN';

    const stateResult = await recordProviderStatus(
      db, orderReference, newStatus, result,
      paymentData?.paymentReference || paymentData?.providerRef || paymentData?.id || null
    );
    if (stateResult.conflict) {
      return res.json({ success: true, status: stateResult.status, reconciliation_required: true });
    }

    if (newStatus === 'SUCCESS' || newStatus === 'SETTLED') {
      const activationResult = await processAndActivate(orderReference, paymentData);
      return res.json({ success: true, status: newStatus, activated: true, ...activationResult });
    }

    res.json({ success: true, status: newStatus, data: paymentData });
  } catch (error) {
    logger.error('ClickPesa status check error', { error: error.message });
    res.status(500).json({ error: 'Imeshindikana kuangalia hali ya malipo' });
  }
};

exports.confirmPayment = async (req, res) => {
  try {
    const { orderReference } = req.params;

    const [rows] = await db.execute(
      'SELECT * FROM clickpesa_transactions WHERE order_reference = ?', [orderReference]
    );
    if (!rows.length) return notFound(res);

    const tx = rows[0];
    if (!ownsPayment(req, tx)) return notFound(res);
    if (tx.processed) {
      const extra = tx.extra_data ? (typeof tx.extra_data === 'string' ? JSON.parse(tx.extra_data) : tx.extra_data) : {};
      if (extra.gift && extra.voucher_code) {
        return res.json({ success: true, status: 'completed', voucher: extra.voucher_code, message: 'Voucher imegeneratiwa!' });
      }
      return res.json({ success: true, status: 'completed', message: 'Malipo yamekamilika!' });
    }

    const result = await clickpesa.queryPaymentStatus(orderReference);
    const paymentData = Array.isArray(result) ? result[0] : result;
    const newStatus = paymentData?.status || tx.status;

    const stateResult = await recordProviderStatus(
      db, orderReference, newStatus, result,
      paymentData?.paymentReference || paymentData?.providerRef || paymentData?.id || null
    );
    if (stateResult.conflict) {
      return res.json({ success: true, status: stateResult.status, reconciliation_required: true });
    }

    if (newStatus === 'SUCCESS' || newStatus === 'SETTLED') {
      const activationResult = await processAndActivate(orderReference, paymentData);
      return res.json({ success: true, status: 'completed', ...activationResult });
    }

    res.json({ success: false, status: newStatus, message: 'Malipo bado yanachakatwa' });
  } catch (error) {
    logger.error('ClickPesa confirm payment error', { error: error.message });
    res.status(500).json({ error: 'Imeshindikana kuthibitisha malipo' });
  }
};

exports.webhook = async (req, res) => {
  try {
    const signature = req.headers['x-clickpesa-signature'];
    const payload = parseClickPesaWebhookPayload(req.body);
    const isValid = clickpesa.verifyWebhookChecksum(payload, signature);
    if (!isValid) {
      logger.warn('ClickPesa webhook invalid checksum');
      return res.status(401).json({ error: 'Invalid checksum' });
    }

    const { id, status, orderReference, collectedAmount, channel } = payload;
    logger.info('ClickPesa webhook received', { orderReference, status, id });

    if (orderReference) {
      const stateResult = await recordProviderStatus(db, orderReference, status || 'UNKNOWN', payload, id || null);
      if (stateResult.conflict) {
        await db.execute(
          `UPDATE payment_reconciliation SET state = 'manual_review', next_attempt_at = NULL,
              locked_by = NULL, locked_until = NULL, last_error = ? WHERE order_reference = ?`,
          ['Conflicting provider status after a paid state', orderReference]
        );
        return res.status(200).json({ status: 'received', conflict: true });
      }
      if (['FAILED', 'CANCELLED', 'CANCELED', 'EXPIRED', 'REFUNDED'].includes(String(status).toUpperCase())) {
        await db.execute(
          `UPDATE payment_reconciliation SET state = 'completed', next_attempt_at = NULL,
              locked_by = NULL, locked_until = NULL WHERE order_reference = ?`,
          [orderReference]
        );
      }

      if (status === 'SUCCESS' || status === 'SETTLED') {
        await processAndActivate(orderReference, payload);
      }
    }

    res.json({ status: 'received' });
  } catch (error) {
    logger.error('ClickPesa webhook error', { error: error.message });
    res.status(500).json({ error: 'Webhook processing failed' });
  }
};

exports.getTransactions = async (req, res) => {
  try {
    const [rows] = await db.execute(
      'SELECT * FROM clickpesa_transactions ORDER BY created_at DESC LIMIT 50'
    );
    res.json({ success: true, transactions: rows });
  } catch (error) {
    logger.error('ClickPesa get transactions error', { error: error.message });
    res.status(500).json({ error: 'Imeshindikana kupata muhtasari' });
  }
};

exports.getBalance = async (req, res) => {
  try {
    const result = await clickpesa.getBalance();
    res.json({ success: true, balance: result });
  } catch (error) {
    logger.error('ClickPesa balance error', { error: error.message });
    res.status(500).json({ error: 'Imeshindikana kupata salio' });
  }
};

async function processAndActivate(orderReference, providerData = null) {
  const evidence = await resolvePaymentEvidence(orderReference, providerData);
  const conn = await db.getConnection();
  const { fulfillClickPesaPayment, activatePackage, connectUserToRouterBestEffort } = require('../services/paymentFulfillment');
  let connect = null;
  let result;
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute('SELECT * FROM clickpesa_transactions WHERE order_reference = ? FOR UPDATE', [orderReference]);
    if (!rows.length) throw new Error(`ClickPesa order not found: ${orderReference}`);
    const tx = rows[0];
    result = await fulfillClickPesaPayment({
      orderReference,
      ...evidence,
      providerRef: evidence.providerRef || tx.clickpesa_id,
    }, conn);
    if (result && result.__connect) {
      connect = result.__connect;
      connect.orderReference = orderReference;
    }
    if (result && result.alreadyProcessed && tx.user_id && tx.purpose === 'package_purchase') {
      const extra = tx.extra_data ? (typeof tx.extra_data === 'string' ? JSON.parse(tx.extra_data) : tx.extra_data) : {};
      if (extra.package_id) {
        const [users] = await conn.execute('SELECT usage_until FROM users WHERE id = ? FOR UPDATE', [tx.user_id]);
        const user = users[0];
        const now = new Date();
        const hasActive = user && user.usage_until && new Date(user.usage_until) > now;
        // Recovery must never re-grant a package that was already applied
        // once and simply expired — polling an old order reference must not
        // become a free-package fountain.
        const [applied] = await conn.execute(
          'SELECT id FROM payments WHERE user_id = ? AND package_id = ? AND activated = 1 ORDER BY id DESC LIMIT 1',
          [tx.user_id, extra.package_id]
        );
        if (!hasActive && !applied.length) {
          const activation = await activatePackage(tx.user_id, extra.package_id, tx.amount, extra, conn);
          if (activation && activation.connect) {
            connect = activation.connect;
            connect.orderReference = orderReference;
          }
        }
      }
    }
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    conn.release();
    logger.error('Process and activate error', { error: error.message, orderReference });
    throw error;
  }
  conn.release();

  // Never talk to the router while holding a DB connection/transaction: a
  // slow router froze the whole portal before. Best-effort, post-commit.
  if (result && result.__connect) {
    // The fulfillment path already captured the connect info above; strip the
    // internal field so it is not spread into JSON responses.
    delete result.__connect;
  }
  if (connect) {
    setImmediate(() => { connectUserToRouterBestEffort(connect); });
  }
  return result;
}

async function _activatePackage(userId, packageId, amount, extraData = {}) {
  try {
    const [packages] = await db.execute('SELECT * FROM packages WHERE id = ?', [packageId]);
    if (!packages.length) return;
    const pkg = packages[0];
    const [users] = await db.execute('SELECT * FROM users WHERE id = ?', [userId]);
    if (!users.length) return;
    const user = users[0];
    const now = new Date();
    const { usageUntil: newUsageUntil } = await require('../utils/packageEntitlement').extendUserPackage(db, userId, pkg);
    await db.execute('UPDATE users SET moneyspent = moneyspent + ?, updated_at = NOW() WHERE id = ?', [amount, userId]);
    await db.execute(
      'INSERT INTO payments (user_id, package_id, amount, payment_method, status, activated, created_at) VALUES (?, ?, ?, "clickpesa", "completed", 1, NOW())',
      [userId, packageId, amount]
    );

    logger.info(`Package activated: user=${userId}, pkg=${pkg.name}, duration=${pkg.duration_hours}h, until=${newUsageUntil}`);

    // Auto-connect to MikroTik router after activation
    const mac = extraData.mac_address || user.mac_address;
    const routerID = extraData.router_id || user.last_router_id;
    if (mac && routerID) {
      try {
        const mikrotikService = require('../utils/mikrotik');
        const uptime = Math.max(0, (newUsageUntil.getTime() - now.getTime()) / 1000);
        await mikrotikService.addUserToRouter(mac, routerID, uptime, 0);
        logger.info(`Auto-connected to router after payment: mac=${mac}, router=${routerID}, uptime=${uptime}s`);
      } catch (routerErr) {
        logger.error('Auto-connect after payment failed (non-critical)', { error: routerErr.message, mac, routerID });
        // Non-critical: user can still press Connect manually
      }
    }
  } catch (error) {
    logger.error('Activate package error', { error: error.message });
  }
}

exports.processAndActivate = processAndActivate;
