const crypto = require('crypto');
const { checkDeviceAccountLimit, recordDeviceAccountBinding } = require('./deviceAccountLimit');

/**
 * Normalize Tanzanian local or international phone strings into 0XXXXXXXXX.
 */
function normalizePortalPhone(raw) {
  let digits = String(raw || '').trim().replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('255') && digits.length === 12) {
    digits = '0' + digits.slice(3);
  } else if (/^[67]\d{8}$/.test(digits)) {
    digits = '0' + digits;
  }
  return /^0[0-9]{9}$/.test(digits) ? digits : null;
}

/**
 * Build lookup variants matching legacy stored phone formats.
 */
function phoneLookupVariants(local0Phone) {
  const digits = String(local0Phone || '').replace(/\D/g, '');
  if (!/^0[0-9]{9}$/.test(digits)) return [];
  const intl = `255${digits.slice(1)}`;
  return [digits, intl, `+${intl}`];
}

/**
 * Resolve an existing active customer by phone, or create a passwordless
 * quick-portal guest row that cannot log in with a password until registered.
 */
async function findOrCreateQuickPortalCustomer(db, { rawPhone, routerID = null, mac = null, location = null, clientIP = null }) {
  const normalizedPhone = normalizePortalPhone(rawPhone);
  if (!normalizedPhone) {
    return { error: 'Weka namba sahihi ya simu (mfano: 0712345678).' };
  }

  const variants = phoneLookupVariants(normalizedPhone);
  const [rows] = await db.execute(
    'SELECT * FROM users WHERE phone_number IN (?, ?, ?) LIMIT 1',
    variants
  );

  if (rows && rows.length > 0) {
    const existing = rows[0];
    if (existing.role !== 'customer' || Number(existing.is_active) === 0) {
      return { error: 'Namba hii haiwezi kutumika kwa huduma ya haraka ya mteja.' };
    }
    if (mac) {
      const limitCheck = await checkDeviceAccountLimit(db, {
        mac,
        userId: existing.id,
        phoneNumber: normalizedPhone
      });
      if (!limitCheck.allowed) {
        return { error: limitCheck.message, status: 429 };
      }
      await recordDeviceAccountBinding(db, { mac, userId: existing.id, phoneNumber: normalizedPhone });
    }
    return { user: existing, normalizedPhone, isNew: false };
  }

  if (mac) {
    const limitCheck = await checkDeviceAccountLimit(db, {
      mac,
      phoneNumber: normalizedPhone
    });
    if (!limitCheck.allowed) {
      return { error: limitCheck.message, status: 429 };
    }
  }

  // Non-bcrypt prefix prevents password login until the user registers via /register.
  const sentinelPassword = `!QUICK!${crypto.randomBytes(16).toString('hex')}`;
  const defaultName = `Mteja ${normalizedPhone.slice(-4)}`;
  const now = new Date();

  const [insertRes] = await db.execute(
    `INSERT INTO users
     (name, phone_number, password, role, package, mac_address, location, last_router_id, ip_address, moneyspent, usage_start, usage_until, free_bytes, last_free_used, verification_code, is_active, created_at, updated_at)
     VALUES (?, ?, ?, "customer", "KARIBU HOT BANDO", NULL, ?, ?, ?, 0, NULL, NULL, 0, NULL, "QUICK", 1, ?, ?)`,
    [defaultName, normalizedPhone, sentinelPassword, location || null, routerID || null, clientIP || null, now, now]
  );

  const [createdRows] = await db.execute('SELECT * FROM users WHERE id = ?', [insertRes.insertId]);
  const createdUser = createdRows?.[0] || {
    id: insertRes.insertId,
    name: defaultName,
    phone_number: normalizedPhone,
    role: 'customer',
    package: 'KARIBU HOT BANDO',
    free_bytes: 0,
    paid_bytes_remaining: 0,
    paid_data_limit_bytes: 0,
    verification_code: 'QUICK',
    is_active: 1
  };
  if (mac && createdUser?.id) {
    await recordDeviceAccountBinding(db, { mac, userId: createdUser.id, phoneNumber: normalizedPhone });
  }
  return { user: createdUser, normalizedPhone, isNew: true };
}

module.exports = {
  normalizePortalPhone,
  phoneLookupVariants,
  findOrCreateQuickPortalCustomer
};
