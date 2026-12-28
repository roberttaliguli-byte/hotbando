const crypto = require('crypto');
const db = require('../config/database');
const mikrotikService = require('../utils/mikrotik');
const { extendUserPackage } = require('../utils/packageEntitlement');
const { currentPortalIdentity } = require('../utils/hotspotLogout');
const { findOrCreateQuickPortalCustomer } = require('../utils/portalQuickCustomer');
const { recordDeviceAccountBinding } = require('../utils/deviceAccountLimit');
const {
    LIVE_AD_SQL,
    MAX_AD_WINDOW_BYTES,
    MAX_DAILY_AD_REWARD_BYTES,
    AD_COOLDOWN_MINUTES,
    buildAdRecommendationWindow,
    normalizeAdCta
} = require('../utils/adPolicy');
const { resolveEffectiveAdDuration } = require('../utils/mediaDuration');

async function resolveRegisteredRouter(routerId) {
    if (!routerId) return null;
    const [rows] = await db.execute(
        'SELECT router_id FROM mikrotiks WHERE router_id = ? LIMIT 1',
        [String(routerId).trim()]
    );
    return rows.length ? rows[0].router_id : null;
}

async function bindPortalDevice(executor, userId, mac, routerID) {
    if (!executor || !userId || !mac || !routerID) return;
    const cleanHex = String(mac).replace(/[^0-9A-F]/gi, '').toLowerCase();
    await executor.execute(
        `UPDATE users
         SET mac_address = NULL, portal_connect_until = NULL, portal_connect_router_id = NULL
         WHERE REPLACE(REPLACE(LOWER(mac_address), ':', ''), '-', '') = ? AND id <> ?`,
        [cleanHex, userId]
    );
    await executor.execute(
        'UPDATE users SET mac_address = ?, last_router_id = ?, last_free_used = COALESCE(last_free_used, NOW()), updated_at = NOW() WHERE id = ?',
        [mac, routerID, userId]
    );
    await recordDeviceAccountBinding(executor, { mac, userId });
}

/**
 * Push updated user MB / internet time entitlement to RouterOS for the
 * currently verified portal session only. Never falls back to legacy account MACs.
 */
async function syncPortalEntitlement(req, userId, { freeBytes, usageUntil }) {
    const identity = currentPortalIdentity(req);
    if (!identity) return false;
    const routerID = await resolveRegisteredRouter(identity.routerID);
    if (!routerID) return false;

    const now = new Date();
    const untilDate = usageUntil ? new Date(usageUntil) : null;
    const hasPaidTime = untilDate && !Number.isNaN(untilDate.getTime()) && untilDate > now;
    const uptime = hasPaidTime ? Math.max(0, Math.round((untilDate.getTime() - now.getTime()) / 1000)) : 0;

    try {
        const syncPromise = Promise.resolve(
            mikrotikService.addUserToRouter(
                identity.mac,
                routerID,
                uptime,
                hasPaidTime ? 0 : Math.max(0, Number(freeBytes || 0))
            )
        ).catch(() => false);
        const inlineTimeoutMs = Math.max(250, parseInt(process.env.ROUTER_INLINE_SYNC_TIMEOUT_MS || '2500', 10));
        let timer;
        const timeoutPromise = new Promise((resolve) => {
            timer = setTimeout(() => resolve(false), inlineTimeoutMs);
            if (timer.unref) timer.unref();
        });
        return Boolean(await Promise.race([syncPromise, timeoutPromise]).finally(() => clearTimeout(timer)));
    } catch (_) {
        return false;
    }
}

async function fetchWindowUsage(executor, userId) {
    const [windowViews] = await executor.execute(
        `SELECT ad_id, data_earned, created_at
         FROM ad_views
         WHERE user_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL ? MINUTE)
         ORDER BY created_at ASC`,
        [userId, AD_COOLDOWN_MINUTES]
    );
    const [windowCtaEvents] = await executor.execute(
        `SELECT ad_id, cta_tier, reward_bytes_granted, reward_minutes_granted, created_at
         FROM ad_cta_events
         WHERE user_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL ? MINUTE)
         ORDER BY created_at ASC`,
        [userId, AD_COOLDOWN_MINUTES]
    );
    return { windowViews, windowCtaEvents };
}

function formatAdForSocialFeed(ad, { likedSet, claimedCtaSet, commentsByAd }) {
    const cta = normalizeAdCta(ad);
    const { effectiveDuration } = resolveEffectiveAdDuration(ad);
    const rewardBytes = Math.max(0, Number(ad.reward_bytes || 0));
    const goldenBytes = cta.cta_tier !== 'none' ? Math.max(0, Number(cta.golden_reward_bytes || 0)) : 0;
    const ctaEffectiveBytes = cta.cta_tier !== 'none' ? Math.max(0, Number(cta.golden_reward_bytes || rewardBytes || 0)) : 0;
    const goldenMinutes = cta.cta_tier !== 'none' ? Math.max(0, Number(cta.golden_reward_minutes || 0)) : 0;
    let ctas = [];
    if (ad.ctas_json) {
        try {
            const parsed = typeof ad.ctas_json === 'string' ? JSON.parse(ad.ctas_json) : ad.ctas_json;
            if (Array.isArray(parsed)) ctas = parsed;
        } catch {}
    }

    return {
        id: ad.id,
        title: ad.title,
        description: ad.description || '',
        image_url: ad.image_url || '',
        video_url: ad.video_url || '',
        is_video: !!ad.video_url,
        duration: effectiveDuration,
        reward_bytes: rewardBytes,
        reward_mb: Math.round(rewardBytes / (1024 * 1024)),
        sponsor_name: ad.company_name || ad.sponsor_name || 'HotBando Sponsor',
        product_id: ad.product_id || null,
        ctas,
        likes_count: Number(ad.likes_count || 0),
        comments_count: Number(ad.comments_count || 0),
        shares_count: Number(ad.shares_count || 0),
        cta_clicks_count: Number(ad.cta_clicks_count || 0),
        views_count: Number(ad.views_count || 0),
        liked_by_me: likedSet.has(Number(ad.id)),
        cta_claimed_in_window: claimedCtaSet.has(Number(ad.id)),
        cta_tier: cta.cta_tier,
        cta_type: cta.cta_type,
        cta_label: cta.cta_label,
        cta_target: cta.cta_target,
        golden_reward_bytes: goldenBytes,
        golden_reward_mb: Math.round(goldenBytes / (1024 * 1024)),
        cta_reward_mb: Math.round(ctaEffectiveBytes / (1024 * 1024)),
        golden_reward_minutes: goldenMinutes,
        recent_comments: commentsByAd.get(Number(ad.id)) || []
    };
}

exports.getSocialFeed = async (req, res) => {
    try {
        const user = req.session.hotbando_user;
        if (!user?.id) {
            return res.status(401).json({ success: false, message: 'Umelazimika kuingia kwenye akaunti yako.' });
        }

        const [ads] = await db.execute(
            `SELECT a.*, u.name AS sponsor_name, u.company_name
             FROM ads a
             LEFT JOIN users u ON a.sponsor_id = u.id
             WHERE ${LIVE_AD_SQL.replace(/\b(approved|is_active|deleted_at|expires_at)\b/g, 'a.$1')}
             ORDER BY a.likes_count DESC, a.created_at DESC, a.id DESC`
        );

        const [{ windowViews, windowCtaEvents }, [myLikes], [recentComments]] = await Promise.all([
            fetchWindowUsage(db, user.id),
            db.execute('SELECT ad_id FROM ad_likes WHERE user_id = ?', [user.id]),
            db.execute(
                `SELECT c.id, c.ad_id, c.comment_text, c.created_at, u.name AS author_name
                 FROM ad_comments c
                 JOIN users u ON u.id = c.user_id
                 ORDER BY c.created_at DESC
                 LIMIT 200`
            )
        ]);

        const likedSet = new Set((myLikes || []).map(r => Number(r.ad_id)));
        const claimedCtaSet = new Set(
            (windowCtaEvents || [])
                .filter(e => Number(e.reward_bytes_granted || 0) > 0 || Number(e.reward_minutes_granted || 0) > 0)
                .map(e => Number(e.ad_id))
        );
        const commentsByAd = new Map();
        for (const c of recentComments || []) {
            const list = commentsByAd.get(Number(c.ad_id)) || [];
            if (list.length < 5) {
                list.push({
                    id: c.id,
                    author: c.author_name || 'Mteja',
                    text: c.comment_text,
                    created_at: c.created_at
                });
                commentsByAd.set(Number(c.ad_id), list);
            }
        }

        const formatted = (ads || []).map(ad => formatAdForSocialFeed(ad, { likedSet, claimedCtaSet, commentsByAd }));
        const { recommendedAds, recommendationWindow } = buildAdRecommendationWindow({
            ads: formatted,
            windowViews: windowViews || [],
            windowCtaEvents: windowCtaEvents || []
        });

        res.json({
            success: true,
            recommendedAds,
            totalLiveAds: formatted.length,
            recommendationWindow
        });
    } catch (error) {
        console.error('❌ Social feed error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kupakia matangazo ya kijamii.' });
    }
};

exports.startFeedAd = async (req, res) => {
    try {
        const user = req.session.hotbando_user;
        if (!user?.id) {
            return res.status(401).json({ success: false, message: 'Umelazimika kuingia kwenye akaunti yako.' });
        }
        const adId = parseInt(req.params.adId, 10);
        if (!adId) return res.status(400).json({ success: false, message: 'Tangazo halijatambuliwa.' });

        const [rows] = await db.execute(`SELECT id FROM ads WHERE id = ? AND ${LIVE_AD_SQL} LIMIT 1`, [adId]);
        if (!rows.length) {
            return res.status(404).json({ success: false, message: 'Tangazo halipatikani kwa sasa.' });
        }

        const token = crypto.randomUUID();
        req.session.ad_start = { ad_id: adId, started_at: Date.now(), token };
        res.json({ success: true, ad_id: adId, start_token: token });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Imeshindikana kuanza tangazo.' });
    }
};

exports.toggleAdLike = async (req, res) => {
    try {
        const user = req.session.hotbando_user;
        if (!user?.id) {
            return res.status(401).json({ success: false, message: 'Umelazimika kuingia kwenye akaunti yako.' });
        }
        const adId = parseInt(req.params.adId, 10);
        if (!adId) return res.status(400).json({ success: false, message: 'Tangazo si sahihi.' });

        const [adRows] = await db.execute(`SELECT id FROM ads WHERE id = ? AND ${LIVE_AD_SQL} LIMIT 1`, [adId]);
        if (!adRows.length) return res.status(404).json({ success: false, message: 'Tangazo halipatikani.' });

        const [existing] = await db.execute(
            'SELECT id FROM ad_likes WHERE ad_id = ? AND user_id = ? LIMIT 1',
            [adId, user.id]
        );

        let liked = false;
        if (existing.length) {
            await db.execute('DELETE FROM ad_likes WHERE id = ?', [existing[0].id]);
            liked = false;
        } else {
            await db.execute('INSERT IGNORE INTO ad_likes (ad_id, user_id, created_at) VALUES (?, ?, NOW())', [adId, user.id]);
            liked = true;
        }

        const [countRows] = await db.execute('SELECT COUNT(*) AS total FROM ad_likes WHERE ad_id = ?', [adId]);
        const likesCount = Number(countRows[0]?.total || 0);
        await db.execute('UPDATE ads SET likes_count = ? WHERE id = ?', [likesCount, adId]);

        res.json({ success: true, adId, liked, likesCount });
    } catch (error) {
        console.error('❌ Toggle ad like error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kuhifadhi like.' });
    }
};

exports.getAdComments = async (req, res) => {
    try {
        const adId = parseInt(req.params.adId, 10);
        if (!adId) return res.status(400).json({ success: false, message: 'Tangazo si sahihi.' });

        const [rows] = await db.execute(
            `SELECT c.id, c.ad_id, c.comment_text, c.created_at, u.name AS author_name
             FROM ad_comments c
             JOIN users u ON u.id = c.user_id
             WHERE c.ad_id = ?
             ORDER BY c.created_at DESC
             LIMIT 100`,
            [adId]
        );

        res.json({
            success: true,
            comments: (rows || []).map(r => ({
                id: r.id,
                author: r.author_name || 'Mteja',
                text: r.comment_text,
                created_at: r.created_at
            }))
        });
    } catch (error) {
        console.error('❌ Get ad comments error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kupakia maoni.' });
    }
};

exports.postAdComment = async (req, res) => {
    try {
        const user = req.session.hotbando_user;
        if (!user?.id) {
            return res.status(401).json({ success: false, message: 'Umelazimika kuingia kwenye akaunti yako.' });
        }
        const adId = parseInt(req.params.adId, 10);
        const text = String(req.body?.comment_text || req.body?.text || '').trim().slice(0, 500);
        if (!adId || !text) {
            return res.status(400).json({ success: false, message: 'Andika maoni kwanza.' });
        }

        const [adRows] = await db.execute(`SELECT id FROM ads WHERE id = ? AND ${LIVE_AD_SQL} LIMIT 1`, [adId]);
        if (!adRows.length) return res.status(404).json({ success: false, message: 'Tangazo halipatikani.' });

        const [insertRes] = await db.execute(
            'INSERT INTO ad_comments (ad_id, user_id, comment_text, created_at) VALUES (?, ?, ?, NOW())',
            [adId, user.id, text]
        );
        const [countRows] = await db.execute('SELECT COUNT(*) AS total FROM ad_comments WHERE ad_id = ?', [adId]);
        const commentsCount = Number(countRows[0]?.total || 0);
        await db.execute('UPDATE ads SET comments_count = ? WHERE id = ?', [commentsCount, adId]);

        res.json({
            success: true,
            comment: {
                id: insertRes.insertId,
                author: user.name || 'Mteja',
                text,
                created_at: new Date().toISOString()
            },
            commentsCount
        });
    } catch (error) {
        console.error('❌ Post ad comment error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kutuma maoni.' });
    }
};

exports.trackAdShare = async (req, res) => {
    try {
        const user = req.session.hotbando_user;
        if (!user?.id) {
            return res.status(401).json({ success: false, message: 'Umelazimika kuingia kwenye akaunti yako.' });
        }
        const adId = parseInt(req.params.adId, 10);
        if (!adId) return res.status(400).json({ success: false, message: 'Tangazo si sahihi.' });

        const [adRows] = await db.execute(`SELECT * FROM ads WHERE id = ? AND ${LIVE_AD_SQL} LIMIT 1`, [adId]);
        if (!adRows.length) return res.status(404).json({ success: false, message: 'Tangazo halipatikani.' });

        let sharesCount = Number(adRows[0]?.shares_count || 0) + 1;
        try {
            await db.execute('UPDATE ads SET shares_count = COALESCE(shares_count, 0) + 1 WHERE id = ?', [adId]);
            const [updated] = await db.execute('SELECT shares_count FROM ads WHERE id = ? LIMIT 1', [adId]);
            if (updated.length && updated[0].shares_count !== undefined && updated[0].shares_count !== null) {
                sharesCount = Number(updated[0].shares_count || 0);
            }
        } catch (colErr) {
            if (colErr?.code !== 'ER_BAD_FIELD_ERROR') throw colErr;
        }

        res.json({ success: true, adId, sharesCount });
    } catch (error) {
        console.error('❌ Track ad share error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kurekodi ushiriki wa tangazo.' });
    }
};

/**
 * Trigger an ad CTA button:
 * - Green CTA (phone, whatsapp, social, website): awards standard MB
 * - Orange CTA (buy, order, apply, install_app): awards Golden MB + Internet Time
 */
exports.triggerAdCta = async (req, res) => {
    try {
        const user = req.session.hotbando_user;
        if (!user?.id) {
            return res.status(401).json({ success: false, message: 'Umelazimika kuingia kwenye akaunti yako.' });
        }
        const adId = parseInt(req.params.adId, 10);
        if (!adId) return res.status(400).json({ success: false, message: 'Tangazo si sahihi.' });

        const [ads] = await db.execute(`SELECT * FROM ads WHERE id = ? AND ${LIVE_AD_SQL} LIMIT 1`, [adId]);
        if (!ads.length) return res.status(404).json({ success: false, message: 'Tangazo halipatikani.' });
        const ad = ads[0];
        const cta = normalizeAdCta(ad);
        if (cta.cta_tier === 'none') {
            return res.status(400).json({ success: false, message: 'Tangazo hili halina kitufe cha hatua.' });
        }

        const isGolden = cta.cta_tier === 'golden_orange';
        const candidateRewardBytes = Math.max(0, Number(cta.golden_reward_bytes || ad.reward_bytes || 0));
        const candidateMinutes = Math.max(0, Number(cta.golden_reward_minutes || 0));

        let grantedBytes = 0;
        let grantedMinutes = 0;
        let newFreeBytes = Number(user.free_bytes || 0);
        let updatedUsageUntil = user.usage_until || null;
        let cooldownBlocked = false;

        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();

            const [lockedUsers] = await conn.execute(
                'SELECT id, free_bytes, usage_until FROM users WHERE id = ? FOR UPDATE',
                [user.id]
            );
            if (!lockedUsers.length) {
                await conn.rollback();
                return res.status(404).json({ success: false, message: 'Akaunti haipatikani.' });
            }

            const [priorClaim] = await conn.execute(
                `SELECT id FROM ad_cta_events
                 WHERE user_id = ? AND ad_id = ? AND (reward_bytes_granted > 0 OR reward_minutes_granted > 0)
                   AND created_at >= DATE_SUB(NOW(), INTERVAL ? MINUTE)
                 LIMIT 1`,
                [user.id, adId, AD_COOLDOWN_MINUTES]
            );

            const { windowViews, windowCtaEvents } = await fetchWindowUsage(conn, user.id);
            const windowEarned = windowViews.reduce((s, r) => s + Number(r.data_earned || 0), 0)
                + windowCtaEvents.reduce((s, r) => s + Number(r.reward_bytes_granted || 0), 0);

            if (priorClaim.length === 0 && windowEarned < MAX_AD_WINDOW_BYTES) {
                const roomBytes = Math.max(0, MAX_AD_WINDOW_BYTES - windowEarned);
                grantedBytes = Math.min(candidateRewardBytes, roomBytes);
                grantedMinutes = candidateMinutes;

                newFreeBytes = Number(lockedUsers[0].free_bytes || 0) + grantedBytes;
                updatedUsageUntil = lockedUsers[0].usage_until;

                if (grantedBytes > 0) {
                    await conn.execute(
                        'UPDATE users SET free_bytes = free_bytes + ?, total_data_earned = COALESCE(total_data_earned, 0) + ?, updated_at = NOW() WHERE id = ?',
                        [grantedBytes, grantedBytes, user.id]
                    );
                }

                if (grantedMinutes > 0) {
                    const ext = await extendUserPackage(conn, user.id, {
                        name: `GOLDEN-${String(ad.title || 'AD').slice(0, 40)}`,
                        duration_hours: grantedMinutes / 60,
                        data_limit_mb: 0
                    });
                    updatedUsageUntil = ext.usageUntil;
                }

                const identity = currentPortalIdentity(req);
                const routerID = identity ? await resolveRegisteredRouter(identity.routerID) : null;
                if (identity && routerID) {
                    await bindPortalDevice(conn, user.id, identity.mac, routerID);
                }
            } else {
                cooldownBlocked = windowEarned >= MAX_AD_WINDOW_BYTES;
            }

            await conn.execute(
                `INSERT INTO ad_cta_events
                 (ad_id, user_id, cta_tier, cta_type, cta_target, reward_bytes_granted, reward_minutes_granted, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`,
                [adId, user.id, cta.cta_tier, cta.cta_type, cta.cta_target, grantedBytes, grantedMinutes]
            );
            await conn.execute('UPDATE ads SET cta_clicks_count = cta_clicks_count + 1 WHERE id = ?', [adId]);

            await conn.commit();
        } catch (txErr) {
            await conn.rollback();
            throw txErr;
        } finally {
            conn.release();
        }

        if (grantedBytes > 0 || grantedMinutes > 0) {
            req.session.hotbando_user.free_bytes = newFreeBytes;
            if (updatedUsageUntil) req.session.hotbando_user.usage_until = updatedUsageUntil;
        }

        const routerConnected = (grantedBytes > 0 || grantedMinutes > 0)
            ? await syncPortalEntitlement(req, user.id, { freeBytes: newFreeBytes, usageUntil: updatedUsageUntil })
            : false;

        const grantedMB = Math.round(grantedBytes / (1024 * 1024));
        const message = (grantedMB > 0 || grantedMinutes > 0)
            ? (isGolden
                ? `Umepata Golden +${grantedMB} MB na muda wa intaneti dakika ${grantedMinutes}!`
                : `Umepata +${grantedMB} MB kwa kutembelea tangazo la ${ad.title}!`)
            : (cooldownBlocked
                ? 'Umefikia kikomo cha 500MB kwa sasa. Subiri dakika 20 kupata zawadi zaidi.'
                : 'Hatua imerekodiwa.');

        const freeMBFormatted = (Math.max(0, Number(newFreeBytes || 0)) / (1024 * 1024)).toFixed(2);
        const untilMs = updatedUsageUntil ? new Date(updatedUsageUntil).getTime() : 0;
        const remainingSeconds = untilMs > Date.now() ? Math.round((untilMs - Date.now()) / 1000) : 0;

        res.json({
            success: true,
            ctaTier: cta.cta_tier,
            ctaType: cta.cta_type,
            ctaTarget: cta.cta_target,
            grantedMB,
            grantedMinutes,
            freeMB: freeMBFormatted,
            freeBytes: Math.max(0, Number(newFreeBytes || 0)),
            remainingSeconds,
            paidActive: remainingSeconds > 0,
            freeActive: Math.max(0, Number(newFreeBytes || 0)) > 0,
            hasActiveBalance: remainingSeconds > 0 || Math.max(0, Number(newFreeBytes || 0)) > 0,
            routerConnected,
            cooldownBlocked,
            message
        });
    } catch (error) {
        console.error('❌ Trigger ad CTA error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kurekodi hatua ya tangazo.' });
    }
};

exports.getSokoProducts = async (req, res) => {
    try {
        const [products] = await db.execute(
            `SELECT id, name, description, category, price, stock_qty, image_url, icon_class, badge_label, bonus_mb, bonus_minutes, total_sold
             FROM soko_products
             WHERE is_active = 1
             ORDER BY total_sold DESC, id DESC`
        );
        res.json({ success: true, products: products || [] });
    } catch (error) {
        console.error('❌ Soko products error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kupakia bidhaa za Soko.' });
    }
};

exports.createSokoOrder = async (req, res) => {
    try {
        const user = req.session.hotbando_user;
        if (!user?.id) {
            return res.status(401).json({ success: false, message: 'Umelazimika kuingia kwenye akaunti yako.' });
        }

        const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
        const normalizedItems = rawItems
            .map(i => ({ productId: parseInt(i.product_id || i.id, 10), quantity: Math.max(1, parseInt(i.quantity || i.qty || 1, 10)) }))
            .filter(i => Number.isFinite(i.productId) && i.productId > 0);

        if (!normalizedItems.length) {
            return res.status(400).json({ success: false, message: 'Chagua angalau bidhaa moja.' });
        }

        const phone = String(req.body?.phone_number || user.phone_number || '').trim().slice(0, 20);
        const deliveryNote = String(req.body?.delivery_note || '').trim().slice(0, 255);
        const orderRef = 'SOKO-' + Date.now().toString(36).toUpperCase() + '-' + crypto.randomBytes(2).toString('hex').toUpperCase();

        let totalAmount = 0;
        let totalBonusMb = 0;
        let totalBonusMinutes = 0;
        let orderId = null;
        let newFreeBytes = Number(user.free_bytes || 0);
        let updatedUsageUntil = user.usage_until || null;

        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();

            const resolvedLines = [];
            for (const item of normalizedItems) {
                const [prodRows] = await conn.execute(
                    'SELECT * FROM soko_products WHERE id = ? AND is_active = 1 FOR UPDATE',
                    [item.productId]
                );
                if (!prodRows.length) {
                    throw Object.assign(new Error('Bidhaa mojawapo haipatikani tena.'), { statusCode: 400 });
                }
                const prod = prodRows[0];
                if (Number(prod.stock_qty) < item.quantity) {
                    throw Object.assign(new Error(`Bidhaa "${prod.name}" haina akiba ya kutosha.`), { statusCode: 400 });
                }

                const unitPrice = Number(prod.price || 0);
                const subtotal = unitPrice * item.quantity;
                totalAmount += subtotal;
                totalBonusMb += Number(prod.bonus_mb || 0) * item.quantity;
                totalBonusMinutes += Number(prod.bonus_minutes || 0) * item.quantity;

                resolvedLines.push({ prod, quantity: item.quantity, unitPrice, subtotal });
            }

            const [orderRes] = await conn.execute(
                `INSERT INTO soko_orders
                 (order_reference, user_id, total_amount, bonus_mb_granted, bonus_minutes_granted, phone_number, status, delivery_note, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, 'paid', ?, NOW(), NOW())`,
                [orderRef, user.id, totalAmount, totalBonusMb, totalBonusMinutes, phone || null, deliveryNote || null]
            );
            orderId = orderRes.insertId;

            for (const line of resolvedLines) {
                await conn.execute(
                    `INSERT INTO soko_order_items (order_id, product_id, product_name, quantity, unit_price, subtotal)
                     VALUES (?, ?, ?, ?, ?, ?)`,
                    [orderId, line.prod.id, line.prod.name, line.quantity, line.unitPrice, line.subtotal]
                );
                await conn.execute(
                    'UPDATE soko_products SET stock_qty = stock_qty - ?, total_sold = total_sold + ?, updated_at = NOW() WHERE id = ?',
                    [line.quantity, line.quantity, line.prod.id]
                );
            }

            const [lockedUsers] = await conn.execute('SELECT id, free_bytes, usage_until FROM users WHERE id = ? FOR UPDATE', [user.id]);
            if (lockedUsers.length) {
                const bonusBytes = totalBonusMb * 1024 * 1024;
                newFreeBytes = Number(lockedUsers[0].free_bytes || 0) + bonusBytes;
                updatedUsageUntil = lockedUsers[0].usage_until;
                if (bonusBytes > 0) {
                    await conn.execute(
                        'UPDATE users SET free_bytes = free_bytes + ?, total_data_earned = COALESCE(total_data_earned, 0) + ?, updated_at = NOW() WHERE id = ?',
                        [bonusBytes, bonusBytes, user.id]
                    );
                }
                if (totalBonusMinutes > 0) {
                    const ext = await extendUserPackage(conn, user.id, {
                        name: 'SOKO BONUS',
                        duration_hours: totalBonusMinutes / 60,
                        data_limit_mb: 0
                    });
                    updatedUsageUntil = ext.usageUntil;
                }
            }

            await conn.commit();
        } catch (txErr) {
            await conn.rollback();
            if (txErr.statusCode) {
                return res.status(txErr.statusCode).json({ success: false, message: txErr.message });
            }
            throw txErr;
        } finally {
            conn.release();
        }

        if (totalBonusMb > 0 || totalBonusMinutes > 0) {
            req.session.hotbando_user.free_bytes = newFreeBytes;
            if (updatedUsageUntil) req.session.hotbando_user.usage_until = updatedUsageUntil;
        }

        const routerConnected = (totalBonusMb > 0 || totalBonusMinutes > 0)
            ? await syncPortalEntitlement(req, user.id, { freeBytes: newFreeBytes, usageUntil: updatedUsageUntil })
            : false;

        const freeMBFormatted = (Math.max(0, Number(newFreeBytes || 0)) / (1024 * 1024)).toFixed(2);
        const untilMs = updatedUsageUntil ? new Date(updatedUsageUntil).getTime() : 0;
        const remainingSeconds = untilMs > Date.now() ? Math.round((untilMs - Date.now()) / 1000) : 0;

        res.json({
            success: true,
            orderId,
            orderReference: orderRef,
            totalAmount,
            bonusMbGranted: totalBonusMb,
            bonusMinutesGranted: totalBonusMinutes,
            freeMB: freeMBFormatted,
            freeBytes: Math.max(0, Number(newFreeBytes || 0)),
            remainingSeconds,
            paidActive: remainingSeconds > 0,
            freeActive: Math.max(0, Number(newFreeBytes || 0)) > 0,
            hasActiveBalance: remainingSeconds > 0 || Math.max(0, Number(newFreeBytes || 0)) > 0,
            routerConnected,
            message: totalBonusMb > 0 || totalBonusMinutes > 0
                ? `Oda ${orderRef} imehifadhiwa! Umepata zawadi ya +${totalBonusMb} MB na dakika ${totalBonusMinutes} za intaneti.`
                : `Oda ${orderRef} imehifadhiwa kikamilifu.`
        });
    } catch (error) {
        console.error('❌ Create Soko order error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kuhifadhi oda.' });
    }
};

exports.getMySokoOrders = async (req, res) => {
    try {
        const user = req.session.hotbando_user;
        if (!user?.id) return res.status(401).json({ success: false, message: 'Umelazimika kuingia.' });

        const [orders] = await db.execute(
            `SELECT id, order_reference, total_amount, bonus_mb_granted, bonus_minutes_granted, status, created_at
             FROM soko_orders
             WHERE user_id = ?
             ORDER BY created_at DESC
             LIMIT 25`,
            [user.id]
        );
        res.json({ success: true, orders: orders || [] });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Imeshindikana kupakia oda zako.' });
    }
};

exports.getQuickAds = async (req, res) => {
    try {
        const [ads] = await db.execute(
            `SELECT a.*, u.name AS sponsor_name, u.company_name
             FROM ads a
             LEFT JOIN users u ON a.sponsor_id = u.id
             WHERE ${LIVE_AD_SQL.replace(/\b(approved|is_active|deleted_at|expires_at)\b/g, 'a.$1')}
             ORDER BY (a.video_url IS NOT NULL AND a.video_url != '') DESC, a.created_at DESC, a.id DESC
             LIMIT 20`
        );

        const list = (ads || []).map(ad => formatAdForSocialFeed(ad, {
            likedSet: new Set(),
            claimedCtaSet: new Set(),
            commentsByAd: new Map()
        }));

        res.json({ success: true, ads: list });
    } catch (error) {
        console.error('❌ Quick ads list error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kupakia matangazo.' });
    }
};

exports.startQuickAd = async (req, res) => {
    try {
        const adId = parseInt(req.params.adId, 10);
        const rawPhone = req.body?.phone_number || req.body?.phoneNumber || req.body?.phone;
        if (!adId) return res.status(400).json({ success: false, message: 'Chagua tangazo kwanza.' });

        const identity = currentPortalIdentity(req);
        const routerID = identity ? await resolveRegisteredRouter(identity.routerID) : null;
        const resolved = await findOrCreateQuickPortalCustomer(db, {
            rawPhone,
            routerID,
            mac: identity?.mac || null,
            location: req.session?.location || null,
            clientIP: req.ip || null
        });
        if (resolved.error) {
            return res.status(resolved.status || 400).json({ success: false, message: resolved.error });
        }

        const [ads] = await db.execute(`SELECT * FROM ads WHERE id = ? AND ${LIVE_AD_SQL} LIMIT 1`, [adId]);
        if (!ads.length) {
            return res.status(404).json({ success: false, message: 'Tangazo halipatikani kwa sasa.' });
        }

        const ad = ads[0];
        const { effectiveDuration } = resolveEffectiveAdDuration(ad);
        const token = crypto.randomUUID();
        req.session.quick_ad_start = {
            ad_id: ad.id,
            user_id: resolved.user.id,
            phone: resolved.normalizedPhone,
            started_at: Date.now(),
            token
        };

        res.json({
            success: true,
            start_token: token,
            phone: resolved.normalizedPhone,
            duration: effectiveDuration,
            reward_mb: Math.round(Number(ad.reward_bytes || 0) / (1024 * 1024))
        });
    } catch (error) {
        console.error('❌ Start quick ad error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kuanzisha tangazo.' });
    }
};

exports.completeQuickAd = async (req, res) => {
    try {
        const adId = parseInt(req.params.adId, 10);
        const watchedDuration = Math.round(Number(req.body?.watched_duration || 0));
        const quickStart = req.session.quick_ad_start;

        if (!quickStart || Number(quickStart.ad_id) !== adId) {
            return res.status(400).json({ success: false, message: 'Anza kutazama tangazo kwanza.' });
        }

        const [ads] = await db.execute(`SELECT * FROM ads WHERE id = ? AND ${LIVE_AD_SQL} LIMIT 1`, [adId]);
        if (!ads.length) {
            return res.status(404).json({ success: false, message: 'Tangazo halipatikani.' });
        }
        const ad = ads[0];
        const { effectiveDuration } = resolveEffectiveAdDuration(ad);
        const minRequired = Math.max(1, Math.ceil(effectiveDuration * 0.8));
        const elapsedSeconds = Math.floor((Date.now() - Number(quickStart.started_at || 0)) / 1000);

        if (watchedDuration < minRequired || elapsedSeconds < minRequired) {
            return res.status(400).json({
                success: false,
                message: `Tazama tangazo kwa angalau sekunde ${minRequired} ili upate MB.`
            });
        }

        const rewardBytes = Math.max(0, Number(ad.reward_bytes || 15 * 1024 * 1024));
        const userId = quickStart.user_id;
        delete req.session.quick_ad_start;

        let newFreeBytes = rewardBytes;
        let lockedUsageUntil = null;
        let rejectMsg = null;

        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();

            const [lockedUsers] = await conn.execute(
                'SELECT id, free_bytes, usage_until FROM users WHERE id = ? FOR UPDATE',
                [userId]
            );
            if (!lockedUsers.length) {
                rejectMsg = 'Namba yako haijatambuliwa.';
            } else {
                const [earnedToday] = await conn.execute(
                    'SELECT COALESCE(SUM(data_earned), 0) AS total FROM ad_views WHERE user_id = ? AND DATE(created_at) = CURDATE()',
                    [userId]
                );
                if (Number(earnedToday[0]?.total || 0) + rewardBytes > MAX_DAILY_AD_REWARD_BYTES) {
                    rejectMsg = 'Umefikia kikomo cha 500MB za matangazo leo. Jaribu tena kesho.';
                } else {
                    await conn.execute(
                        'INSERT INTO ad_views (user_id, ad_id, watched_duration, data_earned, ip_address, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, NOW())',
                        [userId, ad.id, watchedDuration, rewardBytes, req.ip, req.headers['user-agent'] || null]
                    );
                    newFreeBytes = Number(lockedUsers[0].free_bytes || 0) + rewardBytes;
                    lockedUsageUntil = lockedUsers[0].usage_until;
                    await conn.execute(
                        'UPDATE users SET free_bytes = free_bytes + ?, total_data_earned = COALESCE(total_data_earned, 0) + ?, updated_at = NOW() WHERE id = ?',
                        [rewardBytes, rewardBytes, userId]
                    );
                    const identity = currentPortalIdentity(req);
                    const routerID = identity ? await resolveRegisteredRouter(identity.routerID) : null;
                    if (identity && routerID) {
                        await bindPortalDevice(conn, userId, identity.mac, routerID);
                    }
                    await conn.execute('UPDATE ads SET views_count = views_count + 1 WHERE id = ?', [ad.id]);
                }
            }

            if (rejectMsg) {
                await conn.rollback();
            } else {
                await conn.commit();
            }
        } catch (txErr) {
            await conn.rollback();
            throw txErr;
        } finally {
            conn.release();
        }

        if (rejectMsg) {
            return res.status(400).json({ success: false, message: rejectMsg });
        }

        const routerConnected = await syncPortalEntitlement(req, userId, {
            freeBytes: newFreeBytes,
            usageUntil: lockedUsageUntil
        });
        const rewardMB = Math.round(rewardBytes / (1024 * 1024));

        res.json({
            success: true,
            addedMB: rewardMB,
            totalMB: Math.round(newFreeBytes / (1024 * 1024)),
            phone: quickStart.phone,
            routerConnected,
            message: routerConnected
                ? `Umepata +${rewardMB} MB kwenye namba ${quickStart.phone}! WiFi + internet iko tayari.`
                : `Umepata +${rewardMB} MB kwenye namba ${quickStart.phone}. Subiri muunganisho wa router ukamilike.`
        });
    } catch (error) {
        console.error('❌ Complete quick ad error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kutoa zawadi ya tangazo.' });
    }
};

exports.formatAdForSocialFeed = formatAdForSocialFeed;
