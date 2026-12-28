// routes/hotspotApi.js
const express = require('express');
const router = express.Router();
const db = require('../config/database');
const hotspotController = require('../controllers/hotspotController');
const mikrotikService = require('../utils/mikrotik');
const { getRealClientMAC, getRealSSID, formatRemainingTime } = hotspotController.helpers;
const portalRouterIdentity = require('../utils/portalRouterIdentity');
const { collectRouterCandidates, assessPortalRouter, isRouterObservedPublicIp, findRouterByObservedPublicIp } = portalRouterIdentity;
const { issueSessionHandoff, consumeSessionHandoff } = require('../utils/portalSessionHandoff');
const { authRateLimit } = require('../middleware/security');
const {
    MAX_AD_WINDOW_BYTES,
    AD_COOLDOWN_MINUTES,
    buildAdRecommendationWindow
} = require('../utils/adPolicy');
const { logoutHotspotSession } = require('../utils/hotspotLogout');
const socialAdsController = require('../controllers/socialAdsController');

function publicSessionUser(user) {
    if (!user) return null;
    const {
        password, reset_token, reset_token_expiry, verification_code,
        mac_address, last_router_id, ip_address, ...safe
    } = user;
    return safe;
}

function normalizeClientIP(value) {
    return String(value || '').trim().replace(/^::ffff:/i, '').toLowerCase();
}

const BALANCE_FRESHNESS_WINDOW_SECONDS = 120;

// Balances live in the users table, but they are debited by FreeRADIUS
// accounting. Report when that accounting was last persisted for this device
// so the UI never presents an unsynced account balance as live usage.
async function readBalanceFreshness(userId, mac) {
    const unverified = {
        balanceSource: 'account_balance',
        balanceSyncedAt: null,
        balanceFreshness: 'unverified'
    };
    if (!userId || !mac) return unverified;
    try {
        const [rows] = await db.execute(
            `SELECT last_accounting_at FROM radius_usage_sessions
              WHERE user_id = ? AND (mac_address = ? OR REPLACE(UPPER(mac_address), '-', ':') = ?)
              ORDER BY last_accounting_at DESC LIMIT 1`,
            [userId, mac, mac]
        );
        const raw = rows[0]?.last_accounting_at;
        const syncedAt = raw ? new Date(raw) : null;
        if (!syncedAt || Number.isNaN(syncedAt.getTime())) return unverified;
        const ageSeconds = Math.max(0, (Date.now() - syncedAt.getTime()) / 1000);
        return {
            balanceSource: 'radius_accounting',
            balanceSyncedAt: syncedAt.toISOString(),
            balanceFreshness: ageSeconds <= BALANCE_FRESHNESS_WINDOW_SECONDS ? 'recent' : 'stale'
        };
    } catch (_) {
        return unverified;
    }
}

// Establish device session (mirrors GET /hotspot)
router.get('/session', async (req, res) => {
    try {
        // Remove legacy account binding fields from the browser session view.
        // Current device identity lives only in the verified portal fields.
        if (req.session.hotbando_user) {
            req.session.hotbando_user = publicSessionUser(req.session.hotbando_user);
        }
        // Accept a one-time captive-portal -> browser/app handoff token so
        // customers never have to re-type phone & password after leaving the mini-browser.
        const rawHandoff = req.query?.handoff || req.headers['x-hotspot-handoff'];
        let handoffData = null;
        if (rawHandoff) {
            handoffData = await consumeSessionHandoff(rawHandoff);
            if (handoffData?.userId) {
                try {
                    const [handoffUsers] = await db.execute(
                        'SELECT * FROM users WHERE id = ? AND role = "customer" AND is_active = 1 LIMIT 1',
                        [handoffData.userId]
                    );
                    if (handoffUsers.length > 0) {
                        req.session.hotbando_user = publicSessionUser(handoffUsers[0]);
                    }
                } catch (_) {}
            }
        }

        // Accept the x-router-id header the controller already supports, while
        // preserving query/session precedence for existing portal clients.
        const sameVerifiedClient = req.session.portalIdentityVerified === true &&
            normalizeClientIP(req.session.portalClientIP) === normalizeClientIP(req.ip);
        const requestCandidates = collectRouterCandidates({ query: req.query, headers: req.headers });
        const handoffCandidates = handoffData?.routerID
            ? collectRouterCandidates({ query: { router_id: handoffData.routerID } })
            : [];
        const candidates = requestCandidates.length > 0
            ? requestCandidates
            : (handoffCandidates.length > 0
                ? handoffCandidates
                : (sameVerifiedClient ? collectRouterCandidates({ session: req.session }) : []));

        // Only accept a router that is actually registered. A stale or
        // fabricated id (ROUTER_DEFAULT) must never overwrite a valid session.
        let registeredRouter = null;
        for (const candidateRouter of candidates) {
            try {
                const [routers] = await db.execute(
                    `SELECT m.id, m.router_id, m.router_name, m.status, m.ssid, m.latitude, m.longitude,
                            COALESCE(l.name, m.router_name, 'Tanzania') AS location
                     FROM mikrotiks m
                     LEFT JOIN locations l ON m.location_id = l.id
                     WHERE m.router_id = ? AND m.is_active = 1`,
                    [candidateRouter]
                );
                if (routers.length > 0) {
                    registeredRouter = routers[0];
                    break;
                }
            } catch (_) {}
        }

        const checkObservedRouterIp = async (routerId, clientIp) => {
            if (typeof portalRouterIdentity.isRouterObservedPublicIpAsync === 'function') {
                return portalRouterIdentity.isRouterObservedPublicIpAsync(routerId, clientIp);
            }
            return isRouterObservedPublicIp(routerId, clientIp);
        };
        const findObservedRouterByIp = async (clientIp) => {
            if (typeof portalRouterIdentity.findRouterByObservedPublicIpAsync === 'function') {
                return portalRouterIdentity.findRouterByObservedPublicIpAsync(clientIp);
            }
            return findRouterByObservedPublicIp(clientIp);
        };

        // Fallback: when user lands directly on /hotspot/dashboard or /hotspot/login
        // behind a registered HotBando router NAT without ?router_id query params,
        // inspect the observed router NAT IP so logged-in / connecting clients
        // keep HotBando WiFi mode unlocked seamlessly.
        if (!registeredRouter) {
            const observedRouterId = await findObservedRouterByIp(req.ip);
            if (observedRouterId) {
                try {
                    const [routers] = await db.execute(
                        `SELECT m.id, m.router_id, m.router_name, m.status, m.ssid, m.latitude, m.longitude,
                                COALESCE(l.name, m.router_name, 'Tanzania') AS location
                         FROM mikrotiks m
                         LEFT JOIN locations l ON m.location_id = l.id
                         WHERE m.router_id = ? AND m.is_active = 1`,
                        [observedRouterId]
                    );
                    if (routers.length > 0) {
                        registeredRouter = routers[0];
                    }
                } catch (_) {}
            }
        }

        const reportedMac = getRealClientMAC(req)
            || handoffData?.mac
            || (sameVerifiedClient ? req.session.mac : null)
            || null;
        const rawQueryIp = req.query?.ip ? normalizeClientIP(req.query.ip) : null;
        const handoffHotspotIp = handoffData?.hotspotClientIP ? normalizeClientIP(handoffData.hotspotClientIP) : null;
        const queryHotspotIp = (rawQueryIp && /^(\d{1,3}\.){3}\d{1,3}$/.test(rawQueryIp))
            ? rawQueryIp
            : (handoffHotspotIp && /^(\d{1,3}\.){3}\d{1,3}$/.test(handoffHotspotIp)
                ? handoffHotspotIp
                : (sameVerifiedClient && req.session.hotspotClientIP ? normalizeClientIP(req.session.hotspotClientIP) : null));

        let observedMac = null;
        let matchedHotspotIp = null;
        let hotspotClientAliases = [];
        if (registeredRouter) {
            try {
                observedMac = await mikrotikService.resolveClientMAC(registeredRouter.router_id, req.ip);
                if (!observedMac && reportedMac && queryHotspotIp &&
                    await checkObservedRouterIp(registeredRouter.router_id, req.ip)) {
                    observedMac = await mikrotikService.resolveClientMAC(registeredRouter.router_id, queryHotspotIp);
                    if (observedMac) matchedHotspotIp = queryHotspotIp;
                }
                if (observedMac && typeof mikrotikService.resolveClientHostAliases === 'function') {
                    const effectiveIp = matchedHotspotIp || normalizeClientIP(req.ip);
                    const aliases = await mikrotikService.resolveClientHostAliases(registeredRouter.router_id, observedMac, effectiveIp).catch(() => []);
                    if (Array.isArray(aliases) && aliases.length > 0) {
                        hotspotClientAliases = aliases;
                    }
                }
            } catch (_) {
                observedMac = null;
            }
        }
        const reportedNormalized = reportedMac ? String(reportedMac).replace(/[^a-f\d]/gi, '').toLowerCase() : null;
        const observedNormalized = observedMac ? String(observedMac).replace(/[^a-f\d]/gi, '').toLowerCase() : null;
        const mac = observedNormalized && (!reportedNormalized || reportedNormalized === observedNormalized)
            ? observedMac
            : null;
        const ssidshow = getRealSSID(req);
        const location = registeredRouter
            ? registeredRouter.location
            : (req.session.location || 'Tanzania');

        const identityVerified = !!(registeredRouter && mac);
        const alreadyCameFromRouter = !!(registeredRouter && reportedMac && queryHotspotIp);
        const observedHintRouterId = (!identityVerified && !alreadyCameFromRouter)
            ? (registeredRouter && await checkObservedRouterIp(registeredRouter.router_id, req.ip)
                ? registeredRouter.router_id
                : await findObservedRouterByIp(req.ip))
            : null;
        const portalRedirectHint = observedHintRouterId ? 'http://10.5.50.1/status' : null;
        req.session.mac = identityVerified ? mac : null;
        req.session.routerID = registeredRouter ? registeredRouter.router_id : null;
        req.session.ssidshow = ssidshow || req.session.ssidshow;
        req.session.location = location;
        // Default (non-strict) mode preserves the existing `!!registeredRouter`
        // behavior. Strict eligibility is prepared for owner-controlled rollout.
        req.session.onWifi = identityVerified && assessPortalRouter(registeredRouter).onWifi;
        req.session.clientIP = req.ip;
        req.session.portalClientIP = identityVerified ? normalizeClientIP(req.ip) : null;
        req.session.hotspotClientIP = identityVerified ? (matchedHotspotIp || normalizeClientIP(req.ip)) : null;
        req.session.hotspotClientAliases = identityVerified ? hotspotClientAliases : [];
        req.session.portalIdentityVerified = identityVerified;
        req.session.userAgent = req.headers['user-agent'];

        res.set('Cache-Control', 'no-store, private');
        res.json({
            mac: req.session.mac || '',
            routerID: req.session.routerID || '',
            ssidshow: req.session.ssidshow || '',
            location: req.session.location || '',
            onWifi: req.session.onWifi,
            registeredRouter,
            portalRedirectHint,
            identityStatus: identityVerified ? 'verified' : (registeredRouter ? 'unavailable' : 'unverified'),
            user: publicSessionUser(req.session.hotbando_user)
        });
    } catch (error) {
        console.error('❌ API session error:', error);
        res.status(500).json({ error: 'Imeshindikana kuweka kikao.' });
    }
});

// Login / register / voucher / ads delegate to controller (JSON-aware)
// Strict rate limit on auth endpoints: 5 attempts per 15 min per IP
router.post('/session-handoff', authRateLimit, async (req, res) => {
    try {
        const user = req.session?.hotbando_user;
        if (!user?.id) {
            return res.status(401).json({ success: false, message: 'Umelazimika kuingia kwenye akaunti yako.' });
        }
        const issued = await issueSessionHandoff({
            userId: user.id,
            routerID: req.session.routerID || null,
            mac: req.session.mac || null,
            hotspotClientIP: req.session.hotspotClientIP || null
        });
        if (!issued?.token) {
            return res.status(500).json({ success: false, message: 'Imeshindikana kutengeneza kiungo cha kuhamisha kikao.' });
        }
        res.set('Cache-Control', 'no-store, private');
        return res.json({
            success: true,
            handoffToken: issued.token,
            expiresInSeconds: issued.expiresInSeconds
        });
    } catch (_) {
        return res.status(500).json({ success: false, message: 'Imeshindikana kuhamisha kikao.' });
    }
});
router.post('/login', authRateLimit, hotspotController.loginUser);
router.post('/register', authRateLimit, hotspotController.register);
router.post('/connect', requireWifi, hotspotController.connect);
router.post('/disconnect', requireWifi, hotspotController.disconnect);
router.get('/device-status', hotspotController.getDeviceStatus);
router.post('/voucher', requireWifi, hotspotController.voucher);
router.post('/voucher/redeem', requireWifi, hotspotController.voucher);
router.post('/voucher/quick', authRateLimit, requireWifi, (req, res, next) => hotspotController.quickVoucher(req, res, next));
router.get('/get-ad', requireWifi, hotspotController.getAd);
router.get('/ads/random', requireWifi, hotspotController.getAd);
router.get('/ads-list', requireWifi, hotspotController.getAdsList);
router.post('/complete-ad', requireWifi, hotspotController.completeAd);
router.post('/ads/complete', requireWifi, hotspotController.completeAd);

// Social Scroll Feed (recommended ads <= 500MB per 20-min wave, real likes/comments, Green/Orange CTAs) & Soko DB Shop
router.get('/social-feed', requireWifi, (req, res, next) => socialAdsController.getSocialFeed(req, res, next));
router.post('/social-feed/:adId/start', requireWifi, (req, res, next) => socialAdsController.startFeedAd(req, res, next));
router.post('/social-feed/:adId/like', requireWifi, (req, res, next) => socialAdsController.toggleAdLike(req, res, next));
router.get('/social-feed/:adId/comments', requireWifi, (req, res, next) => socialAdsController.getAdComments(req, res, next));
router.post('/social-feed/:adId/comments', requireWifi, (req, res, next) => socialAdsController.postAdComment(req, res, next));
router.post('/social-feed/:adId/share', requireWifi, (req, res, next) => socialAdsController.trackAdShare(req, res, next));
router.post('/social-feed/:adId/cta', requireWifi, (req, res, next) => socialAdsController.triggerAdCta(req, res, next));
router.get('/soko/products', requireWifi, (req, res, next) => socialAdsController.getSokoProducts(req, res, next));
router.post('/soko/order', requireWifi, (req, res, next) => socialAdsController.createSokoOrder(req, res, next));
router.get('/soko/orders', requireWifi, (req, res, next) => socialAdsController.getMySokoOrders(req, res, next));
router.get('/quick-ads', requireWifi, (req, res, next) => socialAdsController.getQuickAds(req, res, next));
router.post('/quick-ads/:adId/start', authRateLimit, requireWifi, (req, res, next) => socialAdsController.startQuickAd(req, res, next));
router.post('/quick-ads/:adId/complete', authRateLimit, requireWifi, (req, res, next) => socialAdsController.completeQuickAd(req, res, next));

// Active internet packages for the subscribe page
router.get('/packages', async (req, res) => {
    try {
        const [packages] = await db.execute(
            'SELECT id, name, description, price, duration_hours FROM packages WHERE is_active = 1 ORDER BY duration_hours ASC'
        );
        res.set('Cache-Control', 'no-store, private');
        res.json({ packages });
    } catch (error) {
        console.error('❌ API packages error:', error);
        res.status(500).json({ error: 'Imeshindikana kupata kifurushi.' });
    }
});

// Middleware: require WiFi connection from registered MikroTik
async function requireWifi(req, res, next) {
    const samePortalClient = req.session.portalIdentityVerified === true &&
        req.session.onWifi === true &&
        normalizeClientIP(req.session.portalClientIP) === normalizeClientIP(req.ip) &&
        req.session.routerID && req.session.mac;
    if (!samePortalClient) {
        req.session.onWifi = false;
        req.session.portalIdentityVerified = false;
        req.session.portalClientIP = null;
        req.session.hotspotClientIP = null;
        req.session.hotspotClientAliases = [];
        req.session.routerID = null;
        req.session.mac = null;
        console.log(`[WiFi] ✗ User ${req.session.hotbando_user?.id || 'unknown'} not on WiFi`);
        return res.status(403).json({
            error: 'Please connect to HotBando WiFi first.',
            onWifi: false,
            redirectTo: '/hotspot',
            debug: {
                hasSession: !!req.session.hotbando_user,
                hasCurrentRouter: !!req.session.routerID,
                hasCurrentDevice: !!req.session.mac
            }
        });
    }
    next();
}

// Authoritative balance helper matching FreeRADIUS (freeradius/perl/hotbando_auth.pl):
// A capped paid package whose paid_bytes_remaining <= 0 or whose account is inactive
// is NOT active even when usage_until is still in the future. Never fall back to paid_data_limit_bytes.
function buildAuthoritativeBalance(user, formatRemaining) {
    const now = new Date();
    let usageUntil = user?.usage_until ? new Date(user.usage_until) : null;
    if (usageUntil && isNaN(usageUntil.getTime())) usageUntil = null;

    const accountActive = user?.is_active === undefined || user?.is_active === null
        ? true
        : Number(user.is_active) === 1;
    const hasPaidTime = Boolean(usageUntil && now < usageUntil);
    const paidDataLimitBytes = Math.max(0, Number(user?.paid_data_limit_bytes || 0));
    const paidBytesRemaining = Math.max(0, Number(user?.paid_bytes_remaining || 0));
    const hasPaidQuota = paidDataLimitBytes === 0 || paidBytesRemaining > 0;
    const paidActive = Boolean(accountActive && hasPaidTime && hasPaidQuota);

    const freeBytesRemaining = accountActive ? Math.max(0, Number(user?.free_bytes || 0)) : 0;
    const freeActive = Boolean(accountActive && freeBytesRemaining > 0);
    const hasActiveBalance = paidActive || freeActive;
    const isActive = paidActive;

    const remainingSeconds = paidActive && usageUntil
        ? Math.max(0, (usageUntil - now) / 1000)
        : 0;
    const roundedRemainingSeconds = Math.round(remainingSeconds);
    const freeMB = (freeBytesRemaining / (1024 * 1024)).toFixed(2);
    const paidMB = paidActive
        ? (paidBytesRemaining > 0
            ? (paidBytesRemaining / (1024 * 1024)).toFixed(2)
            : 'Unlimited')
        : '0.00';

    return {
        accountActive,
        isActive,
        paidActive,
        freeActive,
        hasActiveBalance,
        remainingSeconds: roundedRemainingSeconds,
        remainingTime: paidActive ? formatRemaining(remainingSeconds) : 'Hakuna muda uliobaki',
        freeBytesRemaining,
        freeMB,
        paidBytesRemaining,
        paidDataLimitBytes,
        paidMB
    };
}

// JSON dashboard data. Read-only by design: page loads, refreshes and
// background polls must never grant connectivity. Fulfillment happens only
// through the webhook, payment status checks, reconciler or an explicit user
// action (connect, voucher redemption, advert completion).
router.get('/dashboard', requireWifi, async (req, res) => {
    if (!req.session.hotbando_user) {
        return res.status(401).json({ error: 'Umelazimika kuingia kwenye akaunti yako.' });
    }

    try {
        const [freshUsers] = await db.execute(
            'SELECT * FROM users WHERE id = ?',
            [req.session.hotbando_user.id]
        );
        if (freshUsers.length === 0) {
            return res.status(401).json({ error: 'Akaunti haipatikani.' });
        }
        req.session.hotbando_user = publicSessionUser(freshUsers[0]);
        const user = req.session.hotbando_user;
        const balance = buildAuthoritativeBalance(user, formatRemainingTime);

        const macAddr = req.session.portalIdentityVerified ? req.session.mac : null;
        const routerId = req.session.portalIdentityVerified ? req.session.routerID : null;

        const [
            [todayViews],
            [adLimitSetting],
            [windowViews],
            [windowCtaEvents],
            balanceFreshness
        ] = await Promise.all([
            db.execute(
                'SELECT COUNT(*) as count FROM ad_views WHERE user_id = ? AND DATE(created_at) = CURDATE()',
                [user.id]
            ),
            db.execute(
                'SELECT setting_value FROM system_settings WHERE setting_key = "daily_ad_limit"'
            ),
            db.execute(
                `SELECT ad_id, data_earned, created_at FROM ad_views
                 WHERE user_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL ? MINUTE)
                 ORDER BY created_at ASC`,
                [user.id, AD_COOLDOWN_MINUTES]
            ).catch(() => [[]]),
            db.execute(
                `SELECT ad_id, cta_tier, reward_bytes_granted, reward_minutes_granted, created_at
                 FROM ad_cta_events
                 WHERE user_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL ? MINUTE)
                 ORDER BY created_at ASC`,
                [user.id, AD_COOLDOWN_MINUTES]
            ).catch(() => [[]]),
            readBalanceFreshness(user.id, macAddr)
        ]);

        const dailyAdLimit = adLimitSetting.length > 0 ? parseInt(adLimitSetting[0].setting_value) : 8;
        const adsWatchedToday = Number(todayViews?.[0]?.count || 0);
        const adsRemainingRaw = Math.max(0, dailyAdLimit - adsWatchedToday);

        // Compute live 20-min wave rewarded MB quota so /dashboard never disagrees with /social-feed
        let waveSummary = {
            capMB: Math.round(MAX_AD_WINDOW_BYTES / (1024 * 1024)),
            earnedMB: 0,
            remainingMB: Math.round(MAX_AD_WINDOW_BYTES / (1024 * 1024)),
            cooldownActive: false,
            cooldownSeconds: 0
        };
        try {
            const { recommendationWindow } = buildAdRecommendationWindow({
                ads: [],
                windowViews: Array.isArray(windowViews) ? windowViews : [],
                windowCtaEvents: Array.isArray(windowCtaEvents) ? windowCtaEvents : []
            });
            if (recommendationWindow) waveSummary = recommendationWindow;
        } catch (_) {}

        const adsRemaining = waveSummary.cooldownActive ? 0 : adsRemainingRaw;
        res.set('Cache-Control', 'no-store, private');
        res.json({
            user: {
                id: user.id,
                name: user.name,
                phone_number: user.phone_number,
                package: user.package,
                moneyspent: user.moneyspent,
                free_bytes: balance.freeBytesRemaining,
                paid_bytes_remaining: balance.paidBytesRemaining,
                paid_data_limit_bytes: balance.paidDataLimitBytes,
                usage_start: user.usage_start,
                usage_until: user.usage_until,
                mac_address: macAddr,
                last_router_id: routerId
            },
            location: req.session.location,
            routerID: routerId,
            ssidshow: req.session.ssidshow,
            mac: macAddr,
            mac_address: macAddr,
            last_router_id: routerId,
            onWifi: Boolean(req.session.onWifi),
            portalIdentityVerified: Boolean(req.session.portalIdentityVerified),
            identityStatus: req.session.portalIdentityVerified ? 'verified' : 'unavailable',
            clientIP: req.session.clientIP || req.ip,
            accountActive: balance.accountActive,
            isActive: balance.isActive,
            paidActive: balance.paidActive,
            freeActive: balance.freeActive,
            hasActiveBalance: balance.hasActiveBalance,
            remainingSeconds: balance.remainingSeconds,
            remainingTime: balance.remainingTime,
            freeMB: balance.freeMB,
            free_bytes: balance.freeBytesRemaining,
            paidMB: balance.paidMB,
            paidBytesRemaining: balance.paidBytesRemaining,
            paidDataLimitBytes: balance.paidDataLimitBytes,
            adsWatchedToday,
            adsRemaining,
            dailyAdLimit,
            canWatchAds: adsRemaining > 0 && waveSummary.remainingMB > 0 && !waveSummary.cooldownActive,
            recommendationWindow: waveSummary,
            ...balanceFreshness
        });
    } catch (error) {
        console.error('❌ API dashboard error:', error);
        res.status(500).json({ error: 'Imeshindikana kupata taarifa za akaunti.' });
    }
});

// Data usage endpoint (for real-time usage polling)
router.get('/usage', requireWifi, async (req, res) => {
    const user = req.session.hotbando_user;
    if (!user) {
        return res.status(401).json({ error: 'Umelazimika kuingia kwenye akaunti yako.' });
    }
    try {
        const [users] = await db.execute(
            'SELECT free_bytes, paid_bytes_remaining, paid_data_limit_bytes, usage_until, moneyspent, package, is_active FROM users WHERE id = ?',
            [user.id]
        );
        if (users.length === 0) {
            return res.status(404).json({ error: 'Akaunti haipatikani.' });
        }
        const fresh = users[0];
        req.session.hotbando_user = { ...req.session.hotbando_user, ...fresh };
        const balanceFreshness = await readBalanceFreshness(user.id, req.session.mac);
        const balance = buildAuthoritativeBalance(fresh, formatRemainingTime);
        res.set('Cache-Control', 'no-store, private');
        res.json({
            freeMB: balance.freeMB,
            free_bytes: balance.freeBytesRemaining,
            paidMB: balance.paidMB,
            paidBytesRemaining: balance.paidBytesRemaining,
            paidDataLimitBytes: balance.paidDataLimitBytes,
            accountActive: balance.accountActive,
            isActive: balance.isActive,
            paidActive: balance.paidActive,
            freeActive: balance.freeActive,
            hasActiveBalance: balance.hasActiveBalance,
            remainingSeconds: balance.remainingSeconds,
            remainingTime: balance.remainingTime,
            package: fresh.package,
            moneyspent: fresh.moneyspent,
            ...balanceFreshness
        });
    } catch (error) {
        console.error('❌ API usage error:', error);
        res.status(500).json({ error: 'Imeshindikana kupata matumizi.' });
    }
});

// Payment confirmations and failures remain available after the checkout modal closes.
router.get('/notifications', async (req, res) => {
    const user = req.session.hotbando_user;
    if (!user?.id) return res.status(401).json({ error: 'Umelazimika kuingia kwenye akaunti yako.' });
    try {
        const [rows] = await db.execute(
            `SELECT id, notification_type, title, message, action_url, action_text, is_read, created_at
             FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 10`,
            [user.id]
        );
        res.set('Cache-Control', 'no-store, private');
        res.json({ notifications: rows });
    } catch (error) {
        console.error('Hotspot notifications error:', error);
        res.status(500).json({ error: 'Imeshindikana kupata ujumbe.' });
    }
});

router.post('/notifications/read', async (req, res) => {
    const user = req.session.hotbando_user;
    if (!user?.id) return res.status(401).json({ error: 'Umelazimika kuingia kwenye akaunti yako.' });
    try {
        await db.execute(
            'UPDATE notifications SET is_read = 1, read_at = COALESCE(read_at, NOW()) WHERE user_id = ? AND is_read = 0',
            [user.id]
        );
        res.set('Cache-Control', 'no-store, private');
        res.json({ success: true });
    } catch (error) {
        console.error('Hotspot mark notifications read error:', error);
        res.status(500).json({ error: 'Imeshindikana kusasisha notifications.' });
    }
});

// Logout (JSON)
router.get('/logout', async (req, res) => {
    return logoutHotspotSession(req, res);
});

// CAPTIVE PORTAL DETECTION ENDPOINTS
router.get('/captive/generate_204', (req, res) => {
  if (!req.session.hotbando_user) {
    return res.status(200).send();
  }
  res.status(204).send();
});

router.get('/captive/ncsi.txt', (req, res) => {
  if (!req.session.hotbando_user) {
    return res.status(200).send('Microsoft NCSI');
  }
  res.status(204).send();
});

router.get('/captive/hotspotdetect.html', (req, res) => {
  if (!req.session.hotbando_user) {
    return res.status(200).send('<HTML><HEAD><TITLE>Success</TITLE></HEAD><BODY>Success</BODY></HTML>');
  }
  res.status(204).send();
});

router.get('/captive/status', (req, res) => {
  const user = req.session.hotbando_user;
  res.json({
    authenticated: !!user,
    user: user ? { id: user.id, name: user.name, phone: user.phone_number } : null,
    timestamp: new Date().toISOString()
  });
});

router.post('/logout', async (req, res) => {
    return logoutHotspotSession(req, res);
});

module.exports = router;
