/**
 * Normal-mode HotBando App API — usable anywhere (mobile data, other WiFi).
 * Full data/time usage and package purchases remain gated to verified HotBando
 * WiFi identity; here customers browse the social feed, bundles, offers and
 * collect pending reward credits that convert to real MB on HotBando WiFi.
 */
const express = require('express');
const db = require('../config/database');
const router = express.Router();
const adPolicy = require('../utils/adPolicy');
const LIVE_AD_SQL = adPolicy.LIVE_AD_SQL || 'approved = 1 AND is_active = 1 AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())';
const { formatAdForSocialFeed } = require('../controllers/socialAdsController');
const {
    resolveIdentity,
    getRewardSummary,
    creditAdClick,
    redeemPendingCredits
} = require('../utils/appRewardCredits');

const LIVE_ADS_WHERE = LIVE_AD_SQL.replace(/\b(approved|is_active|deleted_at|expires_at)\b/g, 'a.$1');

router.get('/feed', async (req, res) => {
    try {
        const user = req.session?.hotbando_user;
        const [ads, myLikes, recentComments] = await Promise.all([
            db.execute(
                `SELECT a.*, u.name AS sponsor_name, u.company_name
                 FROM ads a
                 LEFT JOIN users u ON a.sponsor_id = u.id
                 WHERE ${LIVE_ADS_WHERE}
                 ORDER BY a.likes_count DESC, a.created_at DESC, a.id DESC
                 LIMIT 60`
            ),
            user?.id
                ? db.execute('SELECT ad_id FROM ad_likes WHERE user_id = ?', [user.id])
                : Promise.resolve([[]]),
            db.execute(
                `SELECT c.id, c.ad_id, c.comment_text, c.created_at, u.name AS author_name
                 FROM ad_comments c
                 JOIN users u ON u.id = c.user_id
                 ORDER BY c.created_at DESC
                 LIMIT 200`
            )
        ]);
        const likedSet = new Set((myLikes[0] || []).map(r => Number(r.ad_id)));
        const commentsByAd = new Map();
        for (const c of recentComments[0] || []) {
            const list = commentsByAd.get(Number(c.ad_id)) || [];
            if (list.length < 5) {
                list.push({ id: c.id, author: c.author_name || 'Mteja', text: c.comment_text, created_at: c.created_at });
                commentsByAd.set(Number(c.ad_id), list);
            }
        }
        res.set('Cache-Control', 'public, max-age=30');
        res.json({
            success: true,
            ads: (ads[0] || []).map(ad => formatAdForSocialFeed(ad, { likedSet, claimedCtaSet: new Set(), commentsByAd }))
        });
    } catch (error) {
        console.error('❌ App feed error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kupakia ofa.' });
    }
});

router.get('/packages', async (req, res) => {
    try {
        const [packages] = await db.execute(
            'SELECT id, name, description, price, duration_hours, data_limit_mb, speed_limit_mbps FROM packages WHERE is_active = 1 ORDER BY duration_hours ASC'
        );
        const [offers] = await db.execute(
            `SELECT a.id, a.title, a.description, a.image_url, a.reward_bytes, a.cta_label, a.cta_type,
                    a.cta_tier, a.golden_reward_bytes, a.golden_reward_minutes, a.cta_target,
                    u.company_name, u.name AS sponsor_name
             FROM ads a
             LEFT JOIN users u ON a.sponsor_id = u.id
             WHERE ${LIVE_ADS_WHERE} AND (a.cta_target IS NOT NULL OR a.cta_label IS NOT NULL OR a.golden_reward_bytes > 0)
             ORDER BY a.golden_reward_bytes DESC, a.reward_bytes DESC
             LIMIT 12`
        );
        res.set('Cache-Control', 'public, max-age=30');
        res.json({
            success: true,
            packages: packages || [],
            offers: (offers || []).map(o => ({
                id: o.id,
                title: o.title,
                description: o.description || '',
                image_url: o.image_url || '',
                reward_mb: Math.round(Number(o.reward_bytes || 0) / (1024 * 1024)),
                golden_reward_mb: Math.round(Number(o.golden_reward_bytes || 0) / (1024 * 1024)),
                golden_reward_minutes: Number(o.golden_reward_minutes || 0),
                cta_label: o.cta_label || 'Tembelea Sasa',
                cta_type: o.cta_type,
                cta_tier: o.cta_tier,
                sponsor_name: o.company_name || o.sponsor_name || 'HotBando'
            }))
        });
    } catch (error) {
        console.error('❌ App packages error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kupakia vifurushi.' });
    }
});

router.get('/soko/products', async (_req, res) => {
    try {
        const [products] = await db.execute(
            `SELECT id, name, description, category, price, stock_qty, image_url, icon_class, badge_label, bonus_mb, bonus_minutes, total_sold
             FROM soko_products
             WHERE is_active = 1
             ORDER BY total_sold DESC, id DESC`
        );
        res.set('Cache-Control', 'public, max-age=30');
        res.json({ success: true, products: products || [] });
    } catch (error) {
        console.error('❌ App soko products error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kupakia bidhaa za Soko.' });
    }
});

router.get('/rewards', async (req, res) => {
    try {
        const identity = resolveIdentity(req);
        const summary = identity ? await getRewardSummary(identity) : null;
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            onWifi: !!req.session?.onWifi,
            isLoggedIn: !!req.session?.hotbando_user?.id,
            pending_mb: summary?.pending_mb || 0,
            pending_bytes: summary?.pending_bytes || 0,
            total_mb: summary?.total_mb || 0,
            redeemed_mb: summary?.redeemed_mb || 0,
            credits: summary?.credits || []
        });
    } catch (error) {
        console.error('❌ App rewards error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kupakia zawadi.' });
    }
});

router.post('/feed/:adId/click', async (req, res) => {
    try {
        const identity = resolveIdentity(req);
        if (!identity) {
            return res.status(400).json({ success: false, message: 'Fungua akaunti au weka kifaa chako kupokea zawadi.' });
        }
        const adId = parseInt(req.params.adId, 10);
        if (!adId) return res.status(400).json({ success: false, message: 'Ofa si sahihi.' });

        const result = await creditAdClick(identity, adId);
        if (result.error) return res.status(400).json({ success: false, ...result });
        res.json({ success: true, ...result, message: `+${result.credited_mb} MB za zawadi zimehifadhiwa! Zitabadilika kuwa intaneti ukiungana na HotBando WiFi.` });
    } catch (error) {
        console.error('❌ App reward click error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kuhifadhi zawadi.' });
    }
});

router.post('/feed/:adId/like', async (req, res) => {
    try {
        const user = req.session?.hotbando_user;
        if (!user?.id) return res.status(401).json({ success: false, message: 'Ingia kwanza kupenda ofa.' });
        const adId = parseInt(req.params.adId, 10);
        const [ads] = await db.execute(`SELECT id FROM ads a WHERE a.id = ? AND ${LIVE_ADS_WHERE} LIMIT 1`, [adId]);
        if (!ads.length) return res.status(404).json({ success: false, message: 'Ofa haipatikani.' });
        const [existing] = await db.execute('SELECT id FROM ad_likes WHERE ad_id = ? AND user_id = ? LIMIT 1', [adId, user.id]);
        if (existing.length) {
            await db.execute('DELETE FROM ad_likes WHERE id = ?', [existing[0].id]);
            await db.execute('UPDATE ads SET likes_count = GREATEST(0, COALESCE(likes_count, 0) - 1) WHERE id = ?', [adId]);
        } else {
            await db.execute('INSERT IGNORE INTO ad_likes (ad_id, user_id, created_at) VALUES (?, ?, NOW())', [adId, user.id]);
            await db.execute('UPDATE ads SET likes_count = COALESCE(likes_count, 0) + 1 WHERE id = ?', [adId]);
        }
        const [[likeRow]] = await db.execute('SELECT COUNT(*) AS total FROM ad_likes WHERE ad_id = ?', [adId]);
        const likesTotal = Number(likeRow?.total || 0);
        res.json({ success: true, liked: !existing.length, likes_count: likesTotal, likesCount: likesTotal });
    } catch (error) {
        console.error('❌ App like error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kusasisha kupenda.' });
    }
});

router.get('/feed/:adId/comments', async (req, res) => {
    try {
        const adId = parseInt(req.params.adId, 10);
        const [rows] = await db.execute(
            `SELECT c.id, c.comment_text, c.created_at, u.name AS author_name
             FROM ad_comments c JOIN users u ON u.id = c.user_id
             WHERE c.ad_id = ? ORDER BY c.created_at DESC LIMIT 50`,
            [adId]
        );
        const comments = (rows || []).map((c) => ({
            id: c.id,
            author: c.author_name || 'Mteja',
            author_name: c.author_name || 'Mteja',
            text: c.comment_text,
            comment_text: c.comment_text,
            created_at: c.created_at
        }));
        res.json({ success: true, comments });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Imeshindikana kupakia maoni.' });
    }
});

router.post('/feed/:adId/comments', async (req, res) => {
    try {
        const user = req.session?.hotbando_user;
        if (!user?.id) return res.status(401).json({ success: false, message: 'Ingia kwanza uandike maoni.' });
        const adId = parseInt(req.params.adId, 10);
        const text = String(req.body?.comment_text || '').trim().slice(0, 500);
        if (!text) return res.status(400).json({ success: false, message: 'Andika maoni kwanza.' });
        const [ads] = await db.execute(`SELECT id FROM ads a WHERE a.id = ? AND ${LIVE_ADS_WHERE} LIMIT 1`, [adId]);
        if (!ads.length) return res.status(404).json({ success: false, message: 'Ofa haipatikani.' });
        const [ins] = await db.execute('INSERT INTO ad_comments (ad_id, user_id, comment_text, created_at) VALUES (?, ?, ?, NOW())', [adId, user.id, text]);
        await db.execute('UPDATE ads SET comments_count = COALESCE(comments_count, 0) + 1 WHERE id = ?', [adId]);
        const [[cntRow]] = await db.execute('SELECT COUNT(*) AS total FROM ad_comments WHERE ad_id = ?', [adId]);
        res.json({
            success: true,
            commentsCount: Number(cntRow?.total || 1),
            comment: { id: ins?.insertId || Date.now(), author: user.name || 'Wewe', text, created_at: new Date().toISOString() }
        });
    } catch (error) {
        console.error('❌ App comment error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kutuma maoni.' });
    }
});

router.post('/rewards/redeem', async (req, res) => {
    try {
        const user = req.session?.hotbando_user;
        const onWifi = !!req.session?.onWifi && req.session?.portalIdentityVerified === true;
        if (!onWifi) return res.status(403).json({ success: false, message: 'Unganisha kwenye HotBando WiFi kubadilisha zawadi kuwa intaneti.' });
        if (!user?.id) return res.status(401).json({ success: false, message: 'Ingia kwenye akaunti yako kwanza.' });
        const result = await redeemPendingCredits(user.id);
        if (result.error) return res.status(400).json({ success: false, message: result.error });
        if (req.session.hotbando_user) {
            req.session.hotbando_user.free_bytes = result.free_bytes ?? req.session.hotbando_user.free_bytes;
        }
        res.json({
            success: true,
            ...result,
            message: result.redeemed_mb > 0
                ? `+${result.redeemed_mb} MB kutoka kwenye zawadi zako zimeongezwa kwenye salio!`
                : 'Huna zawadi zinazosubiri kuhamishwa kwa sasa.'
        });
    } catch (error) {
        console.error('❌ App reward redeem error:', error);
        res.status(500).json({ success: false, message: 'Imeshindikana kubadilisha zawadi.' });
    }
});

module.exports = router;
