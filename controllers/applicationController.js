const db = require('../config/database');
const logger = require('../utils/logger');
const clickpesa = require('../utils/clickpesa');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { recordProviderStatus } = require('../utils/paymentState');
const { createApplicationAccount } = require('../services/applicationFulfillment');
const { processAndActivate } = require('./clickpesaController');

const APPLICATION_FEES = {
  franchise_owner: 50000,
  sponsor: 30000,
  bank_partner: 0,
  investor: 100000,
  reseller: 20000,
};

const ROLE_LABELS = {
  franchise_owner: 'Franchise Owner',
  sponsor: 'Sponsor / Advertiser',
  bank_partner: 'Bank Partner',
  investor: 'Investor',
  reseller: 'Reseller',
};

exports.getApplicationTypes = async (req, res) => {
  try {
    const types = Object.entries(APPLICATION_FEES).map(([role, fee]) => ({
      role,
      label: ROLE_LABELS[role],
      fee,
      description: getDescription(role),
    }));
    res.json({ success: true, types });
  } catch (error) {
    res.status(500).json({ error: 'Failed to load application types' });
  }
};

exports.submitApplication = async (req, res) => {
  try {
    const { role, name, email, phone, password, company, location, business_type, notes } = req.body;

    if (!role || !name || !phone || !password) {
      return res.status(400).json({ error: 'Jaza sehemu zote zinazohitajika' });
    }
    if (!APPLICATION_FEES.hasOwnProperty(role)) {
      return res.status(400).json({ error: 'Aina ya usajili si sahihi' });
    }

    const normalizedPhone = phone.startsWith('255') ? phone : phone.replace(/^0/, '255');
    const fee = APPLICATION_FEES[role];

    const [existing] = await db.execute(
      'SELECT id FROM applications WHERE phone = ? AND status IN ("pending","payment_made","approved")',
      [normalizedPhone]
    );
    if (existing.length) {
      return res.status(409).json({ error: 'Ombi tayari limewasilishwa kwa namba hii. Subiri ukaguzi.' });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    const [result] = await db.execute(
      `INSERT INTO applications (role, name, email, phone, password_hash, company, location, business_type, notes, fee_amount, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NOW())`,
      [role, name, email || null, normalizedPhone, hashedPassword, company || null, location || null, business_type || null, notes || null, fee]
    );

    const applicationId = result.insertId;
    const refSuffix = crypto.randomBytes(4).readUInt32BE(0) % (36 ** 3);
    const orderRef = `AP${Date.now().toString(36).toUpperCase()}${refSuffix.toString(36).toUpperCase().padStart(3, '0')}`;
    const receiptToken = crypto.randomBytes(32).toString('base64url');
    const receiptTokenHash = crypto.createHash('sha256').update(receiptToken).digest('hex');

    await db.execute(
      'UPDATE applications SET order_reference = ? WHERE id = ?',
      [orderRef, applicationId]
    );

    if (fee === 0) {
      await db.execute('UPDATE applications SET status = "submitted" WHERE id = ?', [applicationId]);
      return res.json({
        success: true,
        applicationId,
        noPayment: true,
        message: 'Ombi limewasilishwa! Utapewa akaunti baada ya ukaguzi.',
      });
    }

    const payResult = await clickpesa.initiateUSSDPush({
      amount: fee,
      phoneNumber: normalizedPhone,
      orderReference: orderRef,
    });

    if (payResult.status === 'FAILED') {
      await db.execute('UPDATE applications SET status = "payment_failed" WHERE id = ?', [applicationId]);
      return res.status(400).json({ error: payResult.message || 'Malipo yameshindikana' });
    }

    await db.execute(
      'UPDATE applications SET status = "payment_pending", clickpesa_response = ? WHERE id = ?',
      [JSON.stringify(payResult), applicationId]
    );

    await db.execute(
      'INSERT INTO clickpesa_transactions (order_reference, user_id, receipt_token_hash, amount, phone, purpose, status, extra_data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [orderRef, null, receiptTokenHash, fee, normalizedPhone, 'application_fee', payResult.status || 'PROCESSING',
       JSON.stringify({ application_id: applicationId, role })]
    );
    await db.execute(
      `INSERT IGNORE INTO payment_reconciliation (order_reference, state, next_attempt_at)
       VALUES (?, 'pending', DATE_ADD(NOW(), INTERVAL 30 SECOND))`,
      [orderRef]
    );

    res.json({
      success: true,
      applicationId,
      orderReference: orderRef,
      receiptToken,
      status: payResult.status,
      channel: payResult.channel,
      fee,
      message: 'Tafadhali angalia simu yako na weka PIN kukamilisha malipo ya ada',
    });
  } catch (error) {
    logger.error('Submit application error', { error: error.message });
    res.status(500).json({ error: 'Imeshindikana kuwasilisha ombi' });
  }
};

exports.checkApplicationStatus = async (req, res) => {
  try {
    const { applicationId } = req.params;

    const [rows] = await db.execute('SELECT * FROM applications WHERE id = ?', [applicationId]);
    if (!rows.length) return res.status(404).json({ error: 'Ombi halijapatikana' });

    const app = rows[0];

    if (app.status === 'payment_pending' && app.order_reference) {
      const txResult = await clickpesa.queryPaymentStatus(app.order_reference);
      const paymentData = Array.isArray(txResult) ? txResult[0] : txResult;
      const newStatus = paymentData?.status || 'UNKNOWN';

      const stateResult = await recordProviderStatus(
        db, app.order_reference, newStatus, txResult,
        paymentData?.paymentReference || paymentData?.providerRef || paymentData?.id || null
      );
      if (stateResult.conflict) {
        return res.json({ success: true, status: stateResult.status, reconciliation_required: true });
      }

      if (newStatus === 'SUCCESS' || newStatus === 'SETTLED') {
        await processAndActivate(app.order_reference, paymentData);

        return res.json({ success: true, status: 'approved', message: 'Malipo yamekamilika! Akaunti yako imeundwa.' });
      }

      if (newStatus === 'FAILED') {
        await db.execute(
          `UPDATE payment_reconciliation SET state = 'completed', next_attempt_at = NULL,
              locked_by = NULL, locked_until = NULL WHERE order_reference = ?`,
          [app.order_reference]
        );
        await db.execute('UPDATE applications SET status = "payment_failed" WHERE id = ?', [applicationId]);
        return res.json({ success: false, status: 'payment_failed', message: 'Malipo yameshindikana' });
      }
    }

    res.json({
      success: true,
      status: app.status,
      role: app.role,
      name: app.name,
    });
  } catch (error) {
    logger.error('Check application status error', { error: error.message });
    res.status(500).json({ error: 'Imeshindikana kuangalia hali' });
  }
};

exports.getApplications = async (req, res) => {
  try {
    const [rows] = await db.execute(
      'SELECT id, role, name, email, phone, company, location, business_type, status, fee_amount, created_at FROM applications ORDER BY created_at DESC'
    );
    res.json({ success: true, applications: rows });
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch applications' });
  }
};

exports.updateApplication = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    const [rows] = await db.execute('SELECT * FROM applications WHERE id = ?', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Application not found' });

    const app = rows[0];

    if (status === 'approved' && app.status !== 'approved') {
      await createAccount(app);
    }

    await db.execute('UPDATE applications SET status = ? WHERE id = ?', [status, id]);
    res.json({ success: true, message: 'Application updated' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update application' });
  }
};

async function createAccount(app) {
  const userId = await createApplicationAccount(db, app);
  logger.info(`New ${app.role} account created from application #${app.id}: ${app.name}`);
  return userId;
}

function getDescription(role) {
  const descs = {
    franchise_owner: 'Ununua sehemu na uendeshe HotBando WiFi. Pata mapato kutoka kwa wateja.',
    sponsor: 'Tangaza bidhaa yako kwenye HotBando WiFi. Fikia maelfu ya wateja.',
    bank_partner: 'Ushirikiano wa benki kupitia HotBando WiFi platform.',
    investor: 'Wekeza kwenye HotBando WiFi na upate faida ya kila mwezi.',
    reseller: 'uuze voucher za HotBando WiFi na upate kamisheni.',
  };
  return descs[role] || '';
}
