const db = require('../config/database');
const adPolicy = require('./adPolicy');
const LIVE_AD_SQL = adPolicy.LIVE_AD_SQL || 'approved = 1 AND is_active = 1 AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())';

const MB = 1024 * 1024;
const DAILY_PENDING_CAP_BYTES = 300 * MB;
const AD_CLICK_COOLDOWN_MINUTES = 15;

let tableEnsured = false;

const CREATE_CREDITS_TABLE = `
CREATE TABLE IF NOT EXISTS \`app_reward_credits\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`user_id\` INT(11) NULL,
  \`device_token\` VARCHAR(64) NULL,
  \`ad_id\` INT(11) NULL,
  \`credit_type\` VARCHAR(32) NOT NULL DEFAULT 'ad_click',
  \`reward_bytes\` BIGINT NOT NULL DEFAULT 0,
  \`status\` ENUM('pending', 'redeemed') NOT NULL DEFAULT 'pending',
  \`redeemed_at\` DATETIME NULL,
  \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  KEY \`idx_arc_user_status\` (\`user_id\`, \`status\`),
  KEY \`idx_arc_device_status\` (\`device_token\`, \`status\`),
  KEY \`idx_arc_identity_ad_created\` (\`user_id\`, \`ad_id\`, \`created_at\`),
  KEY \`idx_arc_device_ad_created\` (\`device_token\`, \`ad_id\`, \`created_at\`),
  KEY \`idx_arc_created\` (\`created_at\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

async function ensureCreditsTable() {
    if (tableEnsured) return true;
    try {
        await db.execute(CREATE_CREDITS_TABLE);
        tableEnsured = true;
        return true;
    } catch (error) {
        console.error('❌ app_reward_credits ensure failed:', error.message);
        return false;
    }
}

function sanitizeDeviceToken(value = '') {
    const token = String(value || '').trim();
    return /^[a-zA-Z0-9_-]{8,64}$/.test(token) ? token : null;
}

function resolveIdentity(req) {
    const userId = Number(req.session?.hotbando_user?.id) || null;
    const deviceToken = sanitizeDeviceToken(
        req.body?.device_token || req.headers['x-device-token'] || req.query?.device_token
    );
    if (!userId && !deviceToken) return null;
    return { userId, deviceToken };
}

function identityClause(identity, alias = '') {
    const prefix = alias ? `${alias}.` : '';
    if (identity.userId) return { sql: `${prefix}user_id = ?`, params: [identity.userId] };
    return { sql: `${prefix}device_token = ? AND ${prefix}user_id IS NULL`, params: [identity.deviceToken] };
}

async function getRewardSummary(identity) {
    if (!identity) return null;
    if (!await ensureCreditsTable()) return null;
    const clause = identityClause(identity);
    const [totals] = await db.execute(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'pending' THEN reward_bytes ELSE 0 END), 0) AS pending_bytes,
           COALESCE(SUM(reward_bytes), 0) AS total_bytes,
           COALESCE(SUM(CASE WHEN status = 'redeemed' THEN reward_bytes ELSE 0 END), 0) AS redeemed_bytes
         FROM app_reward_credits WHERE ${clause.sql}`,
        clause.params
    );
    const [recent] = await db.execute(
        `SELECT id, ad_id, credit_type, reward_bytes, status, created_at, redeemed_at
         FROM app_reward_credits
         WHERE ${clause.sql}
         ORDER BY id DESC LIMIT 25`,
        clause.params
    );
    const pendingBytes = Number(totals[0]?.pending_bytes || 0);
    const totalBytes = Number(totals[0]?.total_bytes || 0);
    const redeemedBytes = Number(totals[0]?.redeemed_bytes || 0);
    return {
        pending_bytes: pendingBytes,
        pending_mb: Math.round(pendingBytes / MB),
        total_mb: Math.round(totalBytes / MB),
        redeemed_mb: Math.round(redeemedBytes / MB),
        credits: (recent || []).map(row => ({
            ...row,
            reward_mb: Math.round(Number(row.reward_bytes || 0) / MB)
        }))
    };
}

async function creditAdClick(identity, adId) {
    if (!await ensureCreditsTable()) return { error: 'Hifadhi ya zawadi haipatikani kwa sasa.' };
    const [ads] = await db.execute(
        `SELECT id, reward_bytes, cta_tier, golden_reward_bytes, golden_reward_minutes
         FROM ads a
         WHERE a.id = ? AND ${LIVE_AD_SQL.replace(/\b(approved|is_active|deleted_at|expires_at)\b/g, 'a.$1')}
         LIMIT 1`,
        [adId]
    );
    const ad = ads[0];
    if (!ad) return { error: 'Ofa hii haipatikani kwa sasa.' };

    const baseBytes = Math.max(0, Number(ad.reward_bytes || 0));
    const goldenBytes = ad.cta_tier === 'golden_orange' ? Math.max(0, Number(ad.golden_reward_bytes || 0)) : 0;
    const rewardBytes = Math.min(baseBytes + goldenBytes, 50 * MB) || 5 * MB;

    const clause = identityClause(identity);
    const [recentClicks] = await db.execute(
        `SELECT created_at FROM app_reward_credits
         WHERE ${clause.sql} AND ad_id = ? AND credit_type = 'ad_click'
         ORDER BY id DESC LIMIT 1`,
        [...clause.params, adId]
    );
    const lastClickAt = recentClicks[0]?.created_at ? new Date(recentClicks[0].created_at).getTime() : 0;
    if (lastClickAt && Date.now() - lastClickAt < AD_CLICK_COOLDOWN_MINUTES * 60 * 1000) {
        const waitMinutes = Math.max(1, Math.ceil((AD_CLICK_COOLDOWN_MINUTES * 60 * 1000 - (Date.now() - lastClickAt)) / 60000));
        return { error: `Subiri dakika ${waitMinutes} kabla ya kupata zawadi tena kwenye ofa hii.`, cooldown: true };
    }

    const [daily] = await db.execute(
        `SELECT COALESCE(SUM(reward_bytes), 0) AS used_today
         FROM app_reward_credits
         WHERE ${clause.sql} AND created_at >= CURDATE()`,
        clause.params
    );
    if (Number(daily[0]?.used_today || 0) + rewardBytes > DAILY_PENDING_CAP_BYTES) {
        return { error: 'Umefikia kikomo cha zawadi za leo. Rudi tena kesho!', dailyCap: true };
    }

    await db.execute(
        `INSERT INTO app_reward_credits (user_id, device_token, ad_id, credit_type, reward_bytes, status)
         VALUES (?, ?, ?, 'ad_click', ?, 'pending')`,
        [identity.userId, identity.userId ? null : identity.deviceToken, adId, rewardBytes]
    );
    await db.execute('UPDATE ads SET cta_clicks_count = COALESCE(cta_clicks_count, 0) + 1 WHERE id = ?', [adId]);

    const summary = await getRewardSummary(identity);
    return {
        credited_mb: Math.round(rewardBytes / MB),
        pending_mb: summary?.pending_mb || Math.round(rewardBytes / MB)
    };
}

/**
 * Convert pending normal-app credits into real free data once a customer is
 * verified on HotBando WiFi. Runs in a transaction so credits can never be
 * redeemed twice.
 */
async function redeemPendingCredits(userId) {
    if (!userId) return { error: 'Ingia kwenye akaunti yako kwanza.' };
    if (!await ensureCreditsTable()) return { error: 'Hifadhi ya zawadi haipatikani kwa sasa.' };

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const [pending] = await conn.execute(
            `SELECT id, reward_bytes, device_token, ad_id, credit_type
             FROM app_reward_credits
             WHERE status = 'pending' AND (user_id = ? OR (? IS NOT NULL AND device_token IN (SELECT device_token FROM app_reward_credits WHERE user_id = ? AND device_token IS NOT NULL)))
             FOR UPDATE`,
            [userId, userId, userId]
        );
        if (!pending.length) {
            await conn.commit();
            return { redeemed_mb: 0, already_empty: true };
        }
        const totalBytes = pending.reduce((sum, row) => sum + Math.max(0, Number(row.reward_bytes || 0)), 0);
        if (!totalBytes) {
            await conn.commit();
            return { redeemed_mb: 0, already_empty: true };
        }
        const ids = pending.map(row => row.id);
        const placeholders = ids.map(() => '?').join(',');
        await conn.execute(
            `UPDATE app_reward_credits SET status = 'redeemed', user_id = ?, redeemed_at = NOW() WHERE id IN (${placeholders})`,
            [userId, ...ids]
        );
        await conn.execute(
            `UPDATE users
             SET free_bytes = COALESCE(free_bytes, 0) + ?,
                 total_data_earned = COALESCE(total_data_earned, 0) + ?,
                 updated_at = NOW()
             WHERE id = ?`,
            [totalBytes, totalBytes, userId]
        );
        const [users] = await conn.execute('SELECT free_bytes FROM users WHERE id = ? LIMIT 1', [userId]);
        await conn.commit();
        return {
            redeemed_mb: Math.round(totalBytes / MB),
            redeemed_credits: ids.length,
            free_bytes: Number(users[0]?.free_bytes || 0)
        };
    } catch (error) {
        try { await conn.rollback(); } catch (_) {}
        throw error;
    } finally {
        conn.release();
    }
}

module.exports = {
    MB,
    ensureCreditsTable,
    sanitizeDeviceToken,
    resolveIdentity,
    getRewardSummary,
    creditAdClick,
    redeemPendingCredits
};
