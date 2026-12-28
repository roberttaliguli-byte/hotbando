// Shared advertising rules: how long an ad runs, how long it is shown,
// how much free data one customer can earn from ads per day, and when
// expired or deleted ads are removed from the database.
const fs = require('fs');
const path = require('path');
const db = require('../config/database');

const MAX_AD_SECONDS = 600;
const MAX_DAILY_AD_REWARD_BYTES = 500 * 1024 * 1024;
const MAX_AD_WINDOW_BYTES = 500 * 1024 * 1024;
const AD_COOLDOWN_MINUTES = 20;
const PURGE_AFTER_HOURS = 24;
const UPLOAD_ROOT = path.join(__dirname, '..', 'public', 'uploads', 'ads');

const STANDARD_GREEN_TYPES = new Set(['phone', 'whatsapp', 'social', 'website']);
const GOLDEN_ORANGE_TYPES = new Set(['buy', 'order', 'apply', 'install_app']);

/**
 * Normalize an ad CTA specification into green (standard MB) vs orange
 * (golden MB + internet time) tiers, or none when no target is supplied.
 */
function normalizeAdCta(input = {}) {
    const rawTier = String(input.cta_tier || '').trim().toLowerCase();
    const rawType = String(input.cta_type || '').trim().toLowerCase();
    const target = String(input.cta_target || '').trim().slice(0, 500);
    const label = String(input.cta_label || '').trim().slice(0, 120);

    let tier = 'none';
    if (rawTier === 'golden_orange' || GOLDEN_ORANGE_TYPES.has(rawType)) {
        tier = 'golden_orange';
    } else if (rawTier === 'standard_green' || STANDARD_GREEN_TYPES.has(rawType) || target) {
        tier = 'standard_green';
    }

    const type = tier === 'golden_orange'
        ? (GOLDEN_ORANGE_TYPES.has(rawType) ? rawType : 'buy')
        : tier === 'standard_green'
            ? (STANDARD_GREEN_TYPES.has(rawType) ? rawType : 'website')
            : null;

    const rawBtnMb = input.cta_reward_mb ?? input.button_reward_mb ?? input.golden_reward_mb;
    const rawBtnBytes = rawBtnMb !== undefined && rawBtnMb !== null && rawBtnMb !== ''
        ? Math.max(0, Number(rawBtnMb) || 0) * 1024 * 1024
        : (input.golden_reward_bytes !== undefined && input.golden_reward_bytes !== null && input.golden_reward_bytes !== ''
            ? Math.max(0, Number(input.golden_reward_bytes) || 0)
            : (tier === 'golden_orange' ? 25 * 1024 * 1024 : 0));

    const goldenMinutes = tier !== 'none'
        ? Math.max(0, parseInt(input.cta_reward_minutes ?? input.golden_reward_minutes ?? (tier === 'golden_orange' ? 30 : 0), 10) || 0)
        : 0;

    return {
        cta_tier: tier,
        cta_type: type,
        cta_label: label || (tier === 'golden_orange' ? 'Nunua / Agiza Sasa' : tier === 'standard_green' ? 'Tembelea Sasa' : null),
        cta_target: target || null,
        golden_reward_bytes: Math.round(rawBtnBytes),
        golden_reward_minutes: goldenMinutes,
    };
}

const PREPARING_NEW_ADS_MESSAGE = 'We are preparing some new ads for you on the way, wait for a few minutes.';

/**
 * Select a recommended wave of ads whose cumulative reward stays < 500 MB
 * (strictly capped below 500 MB of watch rewards), enforcing a 20-minute
 * cooldown once the wave cap or all current wave ads are watched.
 */
function buildAdRecommendationWindow({
    ads = [],
    windowViews = [],
    windowCtaEvents = [],
    includeWatchedInWave = false,
    nowMs = Date.now()
}) {
    const earnedViewBytes = windowViews.reduce((s, r) => s + Number(r.data_earned || 0), 0);
    const earnedCtaBytes = windowCtaEvents.reduce((s, r) => s + Number(r.reward_bytes_granted || 0), 0);
    const earnedWindowBytes = earnedViewBytes + earnedCtaBytes;

    const watchedAdIds = new Set(windowViews.map(v => Number(v.ad_id)));
    const timestamps = [
        ...windowViews.map(v => new Date(v.created_at).getTime()),
        ...windowCtaEvents.map(e => new Date(e.created_at).getTime())
    ].filter(t => Number.isFinite(t));

    const earliestWindowMs = timestamps.length ? Math.min(...timestamps) : null;
    const remainingBudgetBytes = Math.max(0, MAX_AD_WINDOW_BYTES - earnedWindowBytes);

    const watchedAdsInWindow = ads
        .filter(ad => watchedAdIds.has(Number(ad.id)))
        .map(ad => ({ ...ad, watched_already: true }));
    const candidates = ads.filter(ad => !watchedAdIds.has(Number(ad.id)));
    const recommendedAds = [];
    let packedBytes = 0;

    for (const ad of candidates) {
        const baseBytes = Number(ad.reward_bytes || 0);
        const goldenBytes = ad.cta_tier === 'golden_orange' ? Number(ad.golden_reward_bytes || 0) : 0;
        const potentialBytes = Math.max(1024 * 1024, baseBytes + goldenBytes);

        const fitsWaveTotal = earnedWindowBytes + packedBytes + baseBytes < MAX_AD_WINDOW_BYTES
            && packedBytes + potentialBytes <= remainingBudgetBytes;
        const fitsSingleLead = recommendedAds.length === 0 && remainingBudgetBytes >= baseBytes && baseBytes > 0 && earnedWindowBytes + baseBytes < MAX_AD_WINDOW_BYTES;

        if (fitsWaveTotal || fitsSingleLead) {
            recommendedAds.push({ ...ad, watched_already: false });
            packedBytes += potentialBytes;
        }
    }

    const hitCap = earnedWindowBytes >= MAX_AD_WINDOW_BYTES;
    const exhaustedCandidates = ads.length > 0 && recommendedAds.length === 0 && timestamps.length > 0;
    const cooldownActive = (hitCap || exhaustedCandidates) && earliestWindowMs !== null;
    const cooldownEndMs = earliestWindowMs !== null ? earliestWindowMs + (AD_COOLDOWN_MINUTES * 60 * 1000) : null;
    const cooldownSeconds = cooldownActive && cooldownEndMs !== null
        ? Math.max(0, Math.ceil((cooldownEndMs - nowMs) / 1000))
        : 0;
    const isCooldownRunning = cooldownActive && cooldownSeconds > 0;
    const allWatched = isCooldownRunning || (recommendedAds.length === 0 && watchedAdsInWindow.length > 0);

    const waveAds = includeWatchedInWave
        ? [...(isCooldownRunning ? [] : recommendedAds), ...watchedAdsInWindow]
        : (isCooldownRunning ? [] : recommendedAds);

    return {
        recommendedAds: isCooldownRunning ? [] : recommendedAds,
        waveAds,
        recommendationWindow: {
            capMB: Math.round(MAX_AD_WINDOW_BYTES / (1024 * 1024)),
            earnedMB: Number((earnedWindowBytes / (1024 * 1024)).toFixed(2)),
            remainingMB: Number((remainingBudgetBytes / (1024 * 1024)).toFixed(2)),
            recommendedTotalMB: Number((packedBytes / (1024 * 1024)).toFixed(2)),
            cooldownMinutes: AD_COOLDOWN_MINUTES,
            cooldownActive: isCooldownRunning,
            cooldownSeconds,
            allWatched,
            preparingMessage: allWatched ? PREPARING_NEW_ADS_MESSAGE : null,
            nextAvailableAt: cooldownActive && cooldownEndMs ? new Date(cooldownEndMs).toISOString() : null,
        }
    };
}

const DURATION_OPTIONS = {
    '1d': { label: '1 day', days: 1 },
    '5d': { label: '5 days', days: 5 },
    '1w': { label: '1 week', days: 7 },
    '2w': { label: '2 weeks', days: 14 },
    '1m': { label: '1 month', days: 30 },
};

const LIVE_AD_SQL = 'approved = 1 AND is_active = 1 AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())';

function removeAdMedia(urlPath) {
    if (!urlPath || !urlPath.startsWith('/uploads/ads/')) return;
    const fileName = path.basename(urlPath);
    const filePath = path.join(UPLOAD_ROOT, fileName);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
}

async function purgeExpiredAds() {
    const [rows] = await db.execute(
        `SELECT id, video_url, image_url FROM ads
         WHERE (expires_at IS NOT NULL AND expires_at < DATE_SUB(NOW(), INTERVAL ? HOUR))
            OR (deleted_at IS NOT NULL AND deleted_at < DATE_SUB(NOW(), INTERVAL ? HOUR))`,
        [PURGE_AFTER_HOURS, PURGE_AFTER_HOURS]
    );
    for (const ad of rows) {
        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();
            await conn.execute('DELETE FROM ad_views WHERE ad_id = ?', [ad.id]);
            await conn.execute('DELETE FROM ads WHERE id = ?', [ad.id]);
            await conn.commit();
        } catch (err) {
            await conn.rollback();
            console.warn(`⚠️ Could not purge ad ${ad.id}:`, err.message);
            continue;
        } finally {
            conn.release();
        }
        removeAdMedia(ad.video_url);
        removeAdMedia(ad.image_url);
    }
    return rows.length;
}

module.exports = {
    MAX_AD_SECONDS,
    MAX_DAILY_AD_REWARD_BYTES,
    MAX_AD_WINDOW_BYTES,
    AD_COOLDOWN_MINUTES,
    PREPARING_NEW_ADS_MESSAGE,
    STANDARD_GREEN_TYPES,
    GOLDEN_ORANGE_TYPES,
    PURGE_AFTER_HOURS,
    UPLOAD_ROOT,
    DURATION_OPTIONS,
    LIVE_AD_SQL,
    normalizeAdCta,
    buildAdRecommendationWindow,
    purgeExpiredAds,
    removeAdMedia,
};
