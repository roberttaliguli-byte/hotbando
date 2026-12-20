const MAX_ACCOUNTS_PER_MAC = 3;

function normalizeMacHex(mac) {
    const clean = String(mac || '').replace(/[^0-9a-f]/gi, '').toLowerCase();
    return /^[0-9a-f]{12}$/.test(clean) ? clean : null;
}

function normalizePhoneDigits(phone) {
    let digits = String(phone || '').trim().replace(/\D/g, '');
    if (!digits) return null;
    if (digits.startsWith('255') && digits.length === 12) digits = `0${digits.slice(3)}`;
    else if (/^[67]\d{8}$/.test(digits)) digits = `0${digits}`;
    return digits;
}

function isMissingLimitTableError(err) {
    const msg = String(err?.message || '');
    return err?.code === 'ER_NO_SUCH_TABLE' || /device_mac_accounts.*doesn't exist/i.test(msg);
}

/**
 * Enforce a hard limit of 3 distinct customer accounts (phone numbers) per device MAC address.
 * Returning accounts already linked to the MAC remain allowed.
 */
async function checkDeviceAccountLimit(executor, { mac, userId = null, phoneNumber = null, maxAccounts = MAX_ACCOUNTS_PER_MAC } = {}) {
    const macHex = normalizeMacHex(mac);
    if (!executor || !macHex) return { allowed: true, count: 0 };

    let rows = [];
    try {
        const [result] = await executor.execute(
            'SELECT user_id, phone_number FROM device_mac_accounts WHERE mac_hex = ?',
            [macHex]
        );
        rows = Array.isArray(result) ? result : [];
    } catch (err) {
        if (isMissingLimitTableError(err)) return { allowed: true, count: 0 };
        throw err;
    }

    const normPhone = normalizePhoneDigits(phoneNumber);
    const alreadyLinked = rows.some((row) => {
        if (userId && Number(row.user_id) === Number(userId)) return true;
        if (normPhone && normalizePhoneDigits(row.phone_number) === normPhone) return true;
        return false;
    });

    if (alreadyLinked || rows.length < maxAccounts) {
        return { allowed: true, count: rows.length };
    }

    return {
        allowed: false,
        count: rows.length,
        message: 'Too many accounts for this device (maximum 3 accounts allowed per MAC address).'
    };
}

/**
 * Record a customer account <-> device MAC association idempotently.
 */
async function recordDeviceAccountBinding(executor, { mac, userId, phoneNumber = null } = {}) {
    const macHex = normalizeMacHex(mac);
    if (!executor || !macHex || !userId) return;
    const cleanPhone = normalizePhoneDigits(phoneNumber) || (phoneNumber ? String(phoneNumber).trim().slice(0, 20) : null);
    try {
        await executor.execute(
            `INSERT INTO device_mac_accounts (mac_hex, user_id, phone_number, created_at)
             VALUES (?, ?, ?, NOW())
             ON DUPLICATE KEY UPDATE phone_number = COALESCE(VALUES(phone_number), phone_number)`,
            [macHex, userId, cleanPhone]
        );
    } catch (err) {
        if (!isMissingLimitTableError(err)) throw err;
    }
}

module.exports = {
    MAX_ACCOUNTS_PER_MAC,
    normalizeMacHex,
    checkDeviceAccountLimit,
    recordDeviceAccountBinding
};
