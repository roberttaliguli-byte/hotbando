const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const db = require('../config/database');
const clickpesa = require('../utils/clickpesa');
const logger = require('../utils/logger');
const { fulfillOrder } = require('../services/paymentFulfillment');
const { ALLOWED_AD_MEDIA, ALLOWED_AD_EXTS, MAX_IMAGE_BYTES, MAX_AD_MEDIA_BYTES, AD_CHUNK_ROOT, classifyAdMedia } = require('../utils/adUpload');
const { getMp4DurationSeconds } = require('../utils/mediaDuration');
const { normalizeAdCta, removeAdMedia, UPLOAD_ROOT } = require('../utils/adPolicy');

const HOURLY_RATE_TZS = 2000;
const HOUR_MS = 3600 * 1000;
const DAY_MS = 86400 * 1000;

const VALID_TYPES = new Set(['advertiser', 'bank', 'merchant']);
const VALID_CATEGORIES = new Set(['retail', 'food', 'finance', 'telco', 'electronics', 'fashion', 'beauty', 'services', 'other']);
const VALID_PROD_STATUS = new Set(['active', 'draft', 'out']);

function generateAccountCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from({ length: 8 }, () => chars[crypto.randomInt(chars.length)]).join('');
}

function normalizeTzPhoneLocal(raw) {
    let p = String(raw || '').trim().replace(/[\s\-()]/g, '');
    if (p.startsWith('+')) p = p.slice(1);
    if (p.startsWith('255') && p.length === 12) p = `0${p.slice(3)}`;
    if (/^[67][0-9]{8}$/.test(p)) p = `0${p}`;
    return p;
}

function normalizeTzPhoneIntl(raw) {
    const p = String(raw || '').trim().replace(/[\s\-()]/g, '');
    if (p.startsWith('+255')) return p.slice(1);
    if (p.startsWith('255') && p.length >= 12) return p;
    if (p.startsWith('0') && p.length >= 10) return `255${p.slice(1)}`;
    if (/^[67][0-9]{8}$/.test(p)) return `255${p}`;
    return p.replace(/^\+/, '');
}

function currentAnySessionUser(req) {
    const sess = req.session || {};
    const keys = [
        'sponsor_user',
        'bank_user',
        'admin_user',
        'franchise_user',
        'reseller_user',
        'investor_user',
        'hotbando_user',
    ];
    for (const k of keys) {
        if (sess[k] && sess[k].id) return sess[k];
    }
    return null;
}

function parseJsonArray(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw;
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function isValidHttpUrl(url) {
    if (!url) return true;
    try {
        const u = new URL(url);
        return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
        return false;
    }
}

function sanitizeCtas(rawCtas) {
    let list = [];
    if (typeof rawCtas === 'string') {
        list = parseJsonArray(rawCtas);
    } else if (Array.isArray(rawCtas)) {
        list = rawCtas;
    }
    const clean = [];
    for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const label = String(item.label || '').trim().slice(0, 60);
        const url = String(item.url || '').trim().slice(0, 500);
        if (!label && !url) continue;
        if (url && !isValidHttpUrl(url)) {
            throw Object.assign(new Error('CTA URL must start with http:// or https://'), { statusCode: 400 });
        }
        clean.push({ label: label || 'Learn more', url });
    }
    return clean;
}

function inferCtaFromPrimary(primaryCta, linkedProductId) {
    const label = String(primaryCta?.label || '').trim();
    const url = String(primaryCta?.url || '').trim();
    let inferredType = 'website';
    if (linkedProductId && !url) inferredType = 'buy';
    else if (url.includes('wa.me') || url.includes('whatsapp.com')) inferredType = 'whatsapp';
    else if (url.startsWith('tel:')) inferredType = 'phone';
    else if (linkedProductId) inferredType = 'buy';

    return normalizeAdCta({
        cta_type: inferredType,
        cta_label: label || (linkedProductId ? 'Buy Now' : 'Learn more'),
        cta_target: url || (linkedProductId ? `/hotspot/dashboard?tab=soko&product=${linkedProductId}` : ''),
    });
}

function computeAdStatus(ad) {
    const now = Date.now();
    const startMs = ad.schedule_start ? new Date(ad.schedule_start).getTime() : 0;
    const endMs = ad.expires_at ? new Date(ad.expires_at).getTime() : 0;
    const paid = ad.payment_status === 'paid' || !!ad.paid_at;
    const approved = Number(ad.approved) === 1;

    if (ad.deleted_at) return 'ended';
    if (paid) {
        if (endMs && now > endMs) return 'ended';
        if (!approved) return 'scheduled';
        if (startMs && now < startMs) return 'scheduled';
        return 'live';
    }
    if (ad.payment_status === 'pending' || ad.payment_status === 'unpaid' || ad.payment_status === 'failed') {
        return 'unpaid';
    }
    return 'draft';
}

function serializePartnerAd(ad) {
    const ctas = parseJsonArray(ad.ctas_json);
    const hours = Number(ad.schedule_hours || 0)
        || (ad.schedule_start && ad.expires_at
            ? Math.max(1, Math.ceil((new Date(ad.expires_at).getTime() - new Date(ad.schedule_start).getTime()) / HOUR_MS))
            : 24);
    const charge = Number(ad.price_shilling || 0) || (hours * HOURLY_RATE_TZS);
    const mediaUrl = ad.video_url || ad.image_url || '';
    const mediaType = ad.video_url ? 'video/mp4' : (ad.image_url ? 'image/jpeg' : '');
    return {
        id: ad.id,
        title: ad.title,
        body: ad.description || '',
        description: ad.description || '',
        media_url: mediaUrl,
        video_url: ad.video_url || '',
        image_url: ad.image_url || '',
        is_video: !!ad.video_url,
        media_type: mediaType,
        duration: Number(ad.duration || 15),
        ctas: ctas.length ? ctas : (ad.cta_label || ad.cta_target ? [{ label: ad.cta_label || 'Learn more', url: ad.cta_target || '' }] : []),
        productId: ad.product_id || null,
        productSnapshot: ad.product_name
            ? { id: ad.product_id, name: ad.product_name, price: Number(ad.product_price || 0), stock: Number(ad.product_stock || 0), image_url: ad.product_image || null }
            : null,
        start: ad.schedule_start ? new Date(ad.schedule_start).toISOString() : (ad.created_at ? new Date(ad.created_at).toISOString() : null),
        end: ad.expires_at ? new Date(ad.expires_at).toISOString() : null,
        hours,
        charge,
        paymentStatus: ad.payment_status || 'draft',
        paymentMethod: ad.payment_method || null,
        paymentOrderReference: ad.payment_order_reference || null,
        paidAt: ad.paid_at ? new Date(ad.paid_at).toISOString() : null,
        approved: Number(ad.approved) === 1,
        isActive: Number(ad.is_active) === 1,
        status: computeAdStatus(ad),
        viewsCount: Number(ad.views_count || 0),
        clicksCount: Number(ad.cta_clicks_count || 0),
        likesCount: Number(ad.likes_count || 0),
        commentsCount: Number(ad.comments_count || 0),
        updatedAt: ad.updated_at ? new Date(ad.updated_at).toISOString() : null,
    };
}

function serializeProduct(p) {
    return {
        id: p.id,
        name: p.name,
        description: p.description || '',
        desc: p.description || '',
        category: p.category || 'other',
        sku: p.sku || '',
        price: Number(p.price || 0),
        stock: Number(p.stock_qty || 0),
        stock_qty: Number(p.stock_qty || 0),
        status: p.status || (Number(p.is_active) === 1 ? 'active' : 'draft'),
        link: p.product_link || '',
        image: p.image_url || '',
        image_url: p.image_url || '',
        total_sold: Number(p.total_sold || 0),
        updatedAt: p.updated_at ? new Date(p.updated_at).toISOString() : null,
    };
}

async function activateDueScheduledAds(userId) {
    try {
        await db.execute(
            `UPDATE ads a
             JOIN partner_profiles pp ON pp.user_id = a.sponsor_id
             SET a.approved = 1, a.is_active = 1, a.updated_at = NOW()
             WHERE a.sponsor_id = ?
               AND a.deleted_at IS NULL
               AND pp.status = 'approved'
               AND (a.payment_status = 'paid' OR a.paid_at IS NOT NULL)
               AND (a.schedule_start IS NULL OR a.schedule_start <= NOW())
               AND (a.expires_at IS NULL OR a.expires_at > NOW())
               AND (a.approved = 0 OR a.is_active = 0)`,
            [userId]
        );
    } catch {
        // tolerate older tables during isolated unit tests
    }
}

async function loadPartnerProfile(userId) {
    const [rows] = await db.execute('SELECT * FROM partner_profiles WHERE user_id = ? LIMIT 1', [userId]);
    if (!rows.length) return null;
    const p = rows[0];
    return {
        id: p.id,
        userId: p.user_id,
        accountId: p.account_code,
        name: p.business_name,
        type: p.partnership_type,
        category: p.business_category,
        contact: p.contact_person,
        phone: p.phone,
        email: p.email,
        city: p.city || '',
        website: p.website || '',
        note: p.promotion_note || '',
        appStatus: p.status || 'pending',
        adminNote: p.admin_note || '',
        reviewedAt: p.reviewed_at ? new Date(p.reviewed_at).toISOString() : null,
        enrolledAt: p.enrolled_at ? new Date(p.enrolled_at).toISOString() : null,
    };
}

exports.login = async (req, res) => {
    try {
        const identifier = String(req.body?.identifier || req.body?.email || req.body?.phone_number || '').trim();
        const password = String(req.body?.password || '');
        if (!identifier || !password) {
            return res.status(400).json({ success: false, message: 'Ingiza barua pepe au namba ya simu na neno la siri.' });
        }

        const isEmail = identifier.includes('@');
        const phoneLocal = normalizeTzPhoneLocal(identifier);
        const phonePlus = phoneLocal.startsWith('0') ? `+255${phoneLocal.slice(1)}` : identifier;

        const [users] = await db.execute(
            isEmail
                ? 'SELECT * FROM users WHERE LOWER(email) = LOWER(?) AND is_active = 1 LIMIT 1'
                : 'SELECT * FROM users WHERE (phone_number = ? OR phone_number = ? OR phone_number = ?) AND is_active = 1 LIMIT 1',
            isEmail ? [identifier] : [phoneLocal, phonePlus, identifier]
        );
        if (!users.length) {
            return res.status(401).json({ success: false, message: 'Taarifa za kuingia si sahihi.' });
        }
        const user = users[0];
        const valid = await bcrypt.compare(password, user.password);
        if (!valid) {
            return res.status(401).json({ success: false, message: 'Taarifa za kuingia si sahihi.' });
        }

        const partner = await loadPartnerProfile(user.id);
        const allowedPartnerRole = ['sponsor', 'bank_partner', 'admin', 'super_admin', 'franchise_owner', 'reseller', 'investor'].includes(user.role);
        if (!partner && !allowedPartnerRole && user.role !== 'customer') {
            return res.status(403).json({ success: false, message: 'Akaunti hii haina ruhusa ya Partnership.' });
        }

        const sessionData = {
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            phone_number: user.phone_number,
            company_name: user.company_name,
            location: user.location,
            login_time: new Date(),
        };

        await new Promise((resolve, reject) => {
            req.session.regenerate((err) => (err ? reject(err) : resolve()));
        });

        if (user.role === 'customer') req.session.hotbando_user = sessionData;
        else if (user.role === 'bank_partner') req.session.bank_user = sessionData;
        else if (user.role === 'admin' || user.role === 'super_admin') req.session.admin_user = sessionData;
        else if (user.role === 'franchise_owner') req.session.franchise_user = sessionData;
        else if (user.role === 'reseller') req.session.reseller_user = sessionData;
        else if (user.role === 'investor') req.session.investor_user = sessionData;
        else req.session.sponsor_user = sessionData;

        await new Promise((resolve, reject) => {
            req.session.save((err) => (err ? reject(err) : resolve()));
        });

        res.json({
            success: true,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                phone_number: user.phone_number,
            },
            partner,
            redirect: '/partner',
        });
    } catch (error) {
        logger.error('Partner login error', { error: error.message });
        res.status(500).json({ success: false, message: 'Imeshindikana kuingia. Jaribu tena.' });
    }
};

exports.registerOrApply = async (req, res) => {
    const conn = await db.getConnection();
    try {
        const body = req.body || {};
        const businessName = String(body.name || body.business_name || '').trim().slice(0, 255);
        const partnershipType = VALID_TYPES.has(body.type) ? body.type : 'advertiser';
        const category = VALID_CATEGORIES.has(body.category) ? body.category : 'other';
        const contact = String(body.contact || body.contact_person || '').trim().slice(0, 255);
        const phone = String(body.phone || '').trim().slice(0, 30);
        const email = String(body.email || '').trim().slice(0, 255);
        const city = String(body.city || '').trim().slice(0, 120);
        const website = String(body.website || '').trim().slice(0, 500);
        const note = String(body.note || body.promotion_note || '').trim().slice(0, 2000);
        const password = String(body.password || '');

        if (!businessName) return res.status(400).json({ success: false, message: 'Jina la biashara linahitajika.' });
        if (!contact) return res.status(400).json({ success: false, message: 'Jina la mhusika linahitajika.' });
        if (phone.length < 7) return res.status(400).json({ success: false, message: 'Weka namba sahihi ya simu.' });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ success: false, message: 'Weka barua pepe sahihi.' });
        if (website && !isValidHttpUrl(website)) return res.status(400).json({ success: false, message: 'Kiungo lazima kianze na http:// au https://' });

        const sessionUser = currentAnySessionUser(req);
        let userId = sessionUser?.id || null;
        let newlyCreatedRole = null;

        await conn.beginTransaction();

        if (!userId) {
            if (password.length < 6) {
                await conn.rollback();
                return res.status(400).json({ success: false, message: 'Neno la siri linapaswa kuwa na angalau herufi 6.' });
            }
            const cleanLocalPhone = normalizeTzPhoneLocal(phone);
            const cleanPlusPhone = cleanLocalPhone.startsWith('0') ? `+255${cleanLocalPhone.slice(1)}` : cleanLocalPhone;
            const [existing] = await conn.execute(
                'SELECT id FROM users WHERE LOWER(email) = LOWER(?) OR phone_number = ? OR phone_number = ? LIMIT 1',
                [email, cleanLocalPhone, cleanPlusPhone]
            );
            if (existing.length) {
                await conn.rollback();
                return res.status(409).json({
                    success: false,
                    message: 'Namba ya simu au barua pepe tayari ina akaunti. Tafadhali ingia kisha omba Partnership.',
                });
            }

            const role = partnershipType === 'bank' ? 'bank_partner' : 'sponsor';
            const hashed = await bcrypt.hash(password, 10);
            const [insUser] = await conn.execute(
                `INSERT INTO users (name, phone_number, email, password, role, location, company_name, is_active, is_verified, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, NOW())`,
                [contact, cleanLocalPhone, email, hashed, role, city || null, businessName]
            );
            userId = insUser.insertId;
            newlyCreatedRole = role;

            await conn.execute(
                'INSERT INTO wallets (user_id, balance, total_deposited, created_at) VALUES (?, 0, 0, NOW())',
                [userId]
            );
        } else {
            await conn.execute(
                'UPDATE users SET company_name = ?, location = COALESCE(NULLIF(?, ""), location), updated_at = NOW() WHERE id = ?',
                [businessName, city, userId]
            );
        }

        const [existingProfile] = await conn.execute(
            'SELECT id, account_code, status FROM partner_profiles WHERE user_id = ? LIMIT 1 FOR UPDATE',
            [userId]
        );
        const accountCode = existingProfile[0]?.account_code || generateAccountCode();

        if (existingProfile.length) {
            const nextStatus = existingProfile[0].status === 'approved' ? 'approved' : 'pending';
            await conn.execute(
                `UPDATE partner_profiles
                 SET business_name = ?, partnership_type = ?, business_category = ?,
                     contact_person = ?, phone = ?, email = ?, city = ?, website = ?, promotion_note = ?,
                     status = ?
                 WHERE user_id = ?`,
                [businessName, partnershipType, category, contact, phone, email, city || null, website || null, note || null, nextStatus, userId]
            );
        } else {
            await conn.execute(
                `INSERT INTO partner_profiles
                 (user_id, account_code, business_name, partnership_type, business_category, contact_person, phone, email, city, website, promotion_note, status, enrolled_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NOW())`,
                [userId, accountCode, businessName, partnershipType, category, contact, phone, email, city || null, website || null, note || null]
            );
        }

        await conn.commit();

        if (!sessionUser) {
            const sessionPayload = {
                id: userId,
                name: contact,
                email,
                role: newlyCreatedRole,
                phone_number: normalizeTzPhoneLocal(phone),
                company_name: businessName,
                location: city || null,
                login_time: new Date(),
            };
            await new Promise((resolve, reject) => {
                req.session.regenerate((err) => (err ? reject(err) : resolve()));
            });
            if (newlyCreatedRole === 'bank_partner') req.session.bank_user = sessionPayload;
            else req.session.sponsor_user = sessionPayload;
            await new Promise((resolve, reject) => {
                req.session.save((err) => (err ? reject(err) : resolve()));
            });
        } else if (req.session) {
            const activeKey = ['sponsor_user', 'bank_user', 'admin_user', 'franchise_user', 'reseller_user', 'investor_user', 'hotbando_user']
                .find((k) => req.session[k] && req.session[k].id === userId);
            if (activeKey) req.session[activeKey].company_name = businessName;
        }

        const partner = await loadPartnerProfile(userId);
        res.json({
            success: true,
            partner,
            message: partner?.appStatus === 'approved'
                ? 'Taarifa za ushirika zimesasishwa.'
                : 'Ombi la ushirika limepokelewa! Linasubiri ukaguzi wa msimamizi.',
        });
    } catch (error) {
        try { await conn.rollback(); } catch {}
        logger.error('Partner registerOrApply error', { error: error.message });
        res.status(500).json({ success: false, message: 'Imeshindikana kuhifadhi maombi ya ushirika.' });
    } finally {
        conn.release();
    }
};

exports.getState = async (req, res) => {
    try {
        const user = currentAnySessionUser(req);
        if (!user) {
            return res.json({
                success: true,
                authenticated: false,
                user: null,
                partner: null,
                ads: [],
                products: [],
                walletBalance: 0,
            });
        }

        await activateDueScheduledAds(user.id);

        const [partner, [adRows], [productRows], [walletRows]] = await Promise.all([
            loadPartnerProfile(user.id),
            db.execute(
                `SELECT a.*, p.name AS product_name, p.price AS product_price, p.stock_qty AS product_stock, p.image_url AS product_image
                 FROM ads a
                 LEFT JOIN soko_products p ON p.id = a.product_id
                 WHERE a.sponsor_id = ? AND a.deleted_at IS NULL
                 ORDER BY a.updated_at DESC, a.id DESC`,
                [user.id]
            ),
            db.execute(
                `SELECT * FROM soko_products WHERE partner_id = ? ORDER BY updated_at DESC, id DESC`,
                [user.id]
            ),
            db.execute('SELECT balance FROM wallets WHERE user_id = ? LIMIT 1', [user.id]),
        ]);

        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            authenticated: true,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                phone_number: user.phone_number,
                location: user.location,
            },
            partner,
            walletBalance: Number(walletRows?.[0]?.balance || 0),
            ads: (adRows || []).map(serializePartnerAd),
            products: (productRows || []).map(serializeProduct),
        });
    } catch (error) {
        logger.error('Partner workspace state error', { error: error.message });
        res.status(500).json({ success: false, message: 'Imeshindikana kupakia taarifa za partner.' });
    }
};

function resolveRangeSpec(rangeKey, now = Date.now()) {
    const d0 = new Date(now);
    d0.setHours(0, 0, 0, 0);
    const endHour = (Math.floor(now / HOUR_MS) + 1) * HOUR_MS;
    if (rangeKey === 'today') {
        return { from: +d0, to: endHour, bucketMs: HOUR_MS, prevFrom: +d0 - DAY_MS, prevTo: endHour - DAY_MS, label: 'vs yesterday' };
    }
    if (rangeKey === '30d') {
        return { from: endHour - 30 * DAY_MS, to: endHour, bucketMs: DAY_MS, prevFrom: endHour - 60 * DAY_MS, prevTo: endHour - 30 * DAY_MS, label: 'vs prev 30 days' };
    }
    if (rangeKey === 'all') {
        return { from: endHour - 90 * DAY_MS, to: endHour, bucketMs: DAY_MS, prevFrom: null, prevTo: null, label: 'last 90 days' };
    }
    return { from: endHour - 7 * DAY_MS, to: endHour, bucketMs: DAY_MS, prevFrom: endHour - 14 * DAY_MS, prevTo: endHour - 7 * DAY_MS, label: 'vs prev 7 days' };
}

function makeBuckets(from, to, bucketMs) {
    const count = Math.max(1, Math.ceil((to - from) / bucketMs));
    return Array.from({ length: count }, (_, i) => ({
        t: from + i * bucketMs,
        v: 0,
        c: 0,
        p: 0,
        rev: 0,
        spend: 0,
    }));
}

function addRowsToBuckets(buckets, from, bucketMs, rows, field, valueFn) {
    for (const r of rows || []) {
        const ts = new Date(r.ts).getTime();
        if (!Number.isFinite(ts) || ts < from) continue;
        const idx = Math.floor((ts - from) / bucketMs);
        if (idx >= 0 && idx < buckets.length) {
            buckets[idx][field] += Number(valueFn(r) || 0);
        }
    }
}

exports.getAnalytics = async (req, res) => {
    try {
        const user = currentAnySessionUser(req);
        if (!user) return res.status(401).json({ success: false, message: 'Authentication required' });

        const rangeKey = ['today', '7d', '30d', 'all'].includes(req.query.range) ? req.query.range : '7d';
        const spec = resolveRangeSpec(rangeKey);
        const queryStart = new Date(spec.prevFrom !== null ? spec.prevFrom : spec.from);
        const queryEnd = new Date(spec.to);

        const [ads] = await db.execute(
            `SELECT id, title, price_shilling, schedule_hours, schedule_start, expires_at, payment_status, paid_at, approved, is_active, deleted_at, views_count, cta_clicks_count
             FROM ads WHERE sponsor_id = ? AND deleted_at IS NULL`,
            [user.id]
        );
        const adIds = (ads || []).map((a) => Number(a.id));

        const [viewsRows, clicksRows, ordersRows] = await Promise.all([
            adIds.length
                ? db.execute(
                    `SELECT ad_id, created_at AS ts
                     FROM ad_views
                     WHERE ad_id IN (${adIds.map(() => '?').join(',')}) AND created_at >= ? AND created_at < ?`,
                    [...adIds, queryStart, queryEnd]
                ).then(([r]) => r)
                : Promise.resolve([]),
            adIds.length
                ? db.execute(
                    `SELECT ad_id, created_at AS ts
                     FROM ad_cta_events
                     WHERE ad_id IN (${adIds.map(() => '?').join(',')}) AND created_at >= ? AND created_at < ?`,
                    [...adIds, queryStart, queryEnd]
                ).then(([r]) => r)
                : Promise.resolve([]),
            db.execute(
                `SELECT oi.product_id, oi.quantity, oi.subtotal, o.created_at AS ts
                 FROM soko_order_items oi
                 JOIN soko_orders o ON o.id = oi.order_id
                 JOIN soko_products p ON p.id = oi.product_id
                 WHERE p.partner_id = ? AND o.status IN ('paid', 'fulfilled') AND o.created_at >= ? AND o.created_at < ?`,
                [user.id, queryStart, queryEnd]
            ).then(([r]) => r),
        ]);

        const spendRows = (ads || [])
            .filter((a) => (a.payment_status === 'paid' || a.paid_at) && (a.paid_at || a.schedule_start))
            .map((a) => ({
                ad_id: Number(a.id),
                ts: a.paid_at || a.schedule_start,
                amount: Number(a.price_shilling || 0),
            }));

        const filterWindow = (rows, fromMs, toMs) => (rows || []).filter((r) => {
            const t = new Date(r.ts).getTime();
            return Number.isFinite(t) && t >= fromMs && t < toMs;
        });

        const curBuckets = makeBuckets(spec.from, spec.to, spec.bucketMs);
        addRowsToBuckets(curBuckets, spec.from, spec.bucketMs, filterWindow(viewsRows, spec.from, spec.to), 'v', () => 1);
        addRowsToBuckets(curBuckets, spec.from, spec.bucketMs, filterWindow(clicksRows, spec.from, spec.to), 'c', () => 1);
        addRowsToBuckets(curBuckets, spec.from, spec.bucketMs, filterWindow(ordersRows, spec.from, spec.to), 'p', (r) => r.quantity);
        addRowsToBuckets(curBuckets, spec.from, spec.bucketMs, filterWindow(ordersRows, spec.from, spec.to), 'rev', (r) => r.subtotal);
        addRowsToBuckets(curBuckets, spec.from, spec.bucketMs, filterWindow(spendRows, spec.from, spec.to), 'spend', (r) => r.amount);

        let prevBuckets = null;
        if (spec.prevFrom !== null) {
            prevBuckets = makeBuckets(spec.prevFrom, spec.prevTo, spec.bucketMs);
            addRowsToBuckets(prevBuckets, spec.prevFrom, spec.bucketMs, filterWindow(viewsRows, spec.prevFrom, spec.prevTo), 'v', () => 1);
            addRowsToBuckets(prevBuckets, spec.prevFrom, spec.prevTo, filterWindow(clicksRows, spec.prevFrom, spec.prevTo), 'c', () => 1);
            addRowsToBuckets(prevBuckets, spec.prevFrom, spec.prevTo, filterWindow(ordersRows, spec.prevFrom, spec.prevTo), 'p', (r) => r.quantity);
            addRowsToBuckets(prevBuckets, spec.prevFrom, spec.prevTo, filterWindow(ordersRows, spec.prevFrom, spec.prevTo), 'rev', (r) => r.subtotal);
            addRowsToBuckets(prevBuckets, spec.prevFrom, spec.prevTo, filterWindow(spendRows, spec.prevFrom, spec.prevTo), 'spend', (r) => r.amount);
        }

        const sumBuckets = (list) => (list || []).reduce((acc, b) => ({
            v: acc.v + b.v,
            c: acc.c + b.c,
            p: acc.p + b.p,
            rev: acc.rev + b.rev,
            spend: acc.spend + b.spend,
        }), { v: 0, c: 0, p: 0, rev: 0, spend: 0 });

        const curTotals = sumBuckets(curBuckets);
        const prevTotals = prevBuckets ? sumBuckets(prevBuckets) : null;

        // Per-campaign real breakdown across selected window
        const perAdViews = new Map();
        const perAdClicks = new Map();
        for (const r of filterWindow(viewsRows, spec.from, spec.to)) {
            perAdViews.set(Number(r.ad_id), (perAdViews.get(Number(r.ad_id)) || 0) + 1);
        }
        for (const r of filterWindow(clicksRows, spec.from, spec.to)) {
            perAdClicks.set(Number(r.ad_id), (perAdClicks.get(Number(r.ad_id)) || 0) + 1);
        }

        const [productMapRows] = await db.execute(
            `SELECT a.id AS ad_id, COALESCE(SUM(oi.quantity), 0) AS orders, COALESCE(SUM(oi.subtotal), 0) AS revenue
             FROM ads a
             LEFT JOIN soko_order_items oi ON oi.product_id = a.product_id
             LEFT JOIN soko_orders o ON o.id = oi.order_id AND o.status IN ('paid', 'fulfilled') AND o.created_at >= ? AND o.created_at < ?
             WHERE a.sponsor_id = ? AND a.deleted_at IS NULL
             GROUP BY a.id`,
            [new Date(spec.from), new Date(spec.to), user.id]
        );
        const perAdOrders = new Map();
        for (const r of productMapRows || []) {
            perAdOrders.set(Number(r.ad_id), { p: Number(r.orders || 0), rev: Number(r.revenue || 0) });
        }

        const campaigns = (ads || [])
            .map((a) => {
                const st = computeAdStatus(a);
                const v = perAdViews.get(Number(a.id)) || 0;
                const c = perAdClicks.get(Number(a.id)) || 0;
                const ord = perAdOrders.get(Number(a.id)) || { p: 0, rev: 0 };
                const spend = (a.payment_status === 'paid' || a.paid_at) ? Number(a.price_shilling || 0) : 0;
                return {
                    id: a.id,
                    title: a.title,
                    status: st,
                    end: a.expires_at ? new Date(a.expires_at).toISOString() : null,
                    v,
                    c,
                    p: ord.p,
                    rev: ord.rev,
                    spend,
                    ctr: v ? c / v : 0,
                    roas: spend ? ord.rev / spend : 0,
                };
            });

        res.json({
            success: true,
            range: rangeKey,
            label: spec.label,
            bucketType: spec.bucketMs === HOUR_MS ? 'hour' : 'day',
            cur: curBuckets,
            prev: prevBuckets,
            totals: curTotals,
            prevTotals,
            campaigns,
        });
    } catch (error) {
        logger.error('Partner analytics error', { error: error.message });
        res.status(500).json({ success: false, message: 'Imeshindikana kupakia takwimu.' });
    }
};

exports.getChunkUploadStatus = async (req, res) => {
    try {
        const user = currentAnySessionUser(req);
        if (!user) return res.status(401).json({ success: false, message: 'Authentication required' });

        const rawId = String(req.query?.uploadId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
        if (!rawId || rawId.length < 8) {
            return res.status(400).json({ success: false, message: 'Invalid uploadId' });
        }
        const dir = path.join(AD_CHUNK_ROOT, `${user.id}_${rawId}`);
        if (!fs.existsSync(dir)) {
            return res.json({ success: true, uploaded: [] });
        }
        const files = fs.readdirSync(dir);
        const uploaded = files
            .map((name) => /^part_(\d+)$/.exec(name))
            .filter(Boolean)
            .map((m) => parseInt(m[1], 10))
            .filter((n) => Number.isInteger(n) && n >= 0)
            .sort((a, b) => a - b);
        res.json({ success: true, uploaded });
    } catch (error) {
        logger.error('Partner chunk status error', { error: error.message });
        res.status(500).json({ success: false, message: 'Failed to check upload status' });
    }
};

exports.uploadMediaChunk = async (req, res) => {
    try {
        const user = currentAnySessionUser(req);
        if (!user) return res.status(401).json({ success: false, message: 'Authentication required' });

        const rawId = String(req.body?.uploadId || req.query?.uploadId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
        const index = parseInt(req.body?.index ?? req.query?.index, 10);
        if (!rawId || rawId.length < 8) {
            return res.status(400).json({ success: false, message: 'Invalid uploadId' });
        }
        if (!Number.isInteger(index) || index < 0 || index > 2000) {
            return res.status(400).json({ success: false, message: 'Invalid chunk index' });
        }
        if (!req.file || !req.file.buffer) {
            return res.status(400).json({ success: false, message: 'Chunk data is missing' });
        }

        const dir = path.join(AD_CHUNK_ROOT, `${user.id}_${rawId}`);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `part_${String(index).padStart(5, '0')}`), req.file.buffer);
        res.json({ success: true, index });
    } catch (error) {
        logger.error('Partner chunk upload error', { error: error.message });
        res.status(500).json({ success: false, message: 'Failed to store upload chunk' });
    }
};

exports.completeMediaUpload = async (req, res) => {
    try {
        const user = currentAnySessionUser(req);
        if (!user) return res.status(401).json({ success: false, message: 'Authentication required' });

        const rawId = String(req.body?.uploadId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
        const totalChunks = parseInt(req.body?.totalChunks, 10);
        const filename = String(req.body?.filename || 'video.mp4');
        const mime = String(req.body?.mime || '').toLowerCase();
        if (!rawId || !Number.isInteger(totalChunks) || totalChunks <= 0 || totalChunks > 2000) {
            return res.status(400).json({ success: false, message: 'Invalid chunked upload metadata' });
        }

        const ext = path.extname(filename).toLowerCase() || '.mp4';
        const mediaType = ALLOWED_AD_MEDIA[mime] || ALLOWED_AD_EXTS[ext] || (mime.startsWith('video/') ? 'video' : null);
        if (!mediaType) {
            return res.status(400).json({ success: false, message: 'Unsupported video or image format.' });
        }

        const dir = path.join(AD_CHUNK_ROOT, `${user.id}_${rawId}`);
        if (!fs.existsSync(dir)) {
            return res.status(404).json({ success: false, message: 'Upload session expired. Please retry.' });
        }

        fs.mkdirSync(UPLOAD_ROOT, { recursive: true });
        const outName = `ad_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
        const outPath = path.join(UPLOAD_ROOT, outName);

        let totalBytes = 0;
        const fdOut = fs.openSync(outPath, 'w');
        try {
            for (let i = 0; i < totalChunks; i++) {
                const partPath = path.join(dir, `part_${String(i).padStart(5, '0')}`);
                if (!fs.existsSync(partPath)) {
                    throw Object.assign(new Error(`Missing chunk ${i + 1} of ${totalChunks}`), { statusCode: 400 });
                }
                const buf = fs.readFileSync(partPath);
                totalBytes += buf.length;
                if (totalBytes > MAX_AD_MEDIA_BYTES) {
                    throw Object.assign(new Error('Uploaded media exceeds 100MB limit.'), { statusCode: 413 });
                }
                fs.writeSync(fdOut, buf);
            }
        } catch (err) {
            try { fs.closeSync(fdOut); } catch {}
            try { fs.unlinkSync(outPath); } catch {}
            return res.status(err.statusCode || 500).json({ success: false, message: err.message || 'Failed to assemble video' });
        }
        fs.closeSync(fdOut);
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}

        const mediaUrl = `/uploads/ads/${outName}`;
        const duration = mediaType === 'video' ? (getMp4DurationSeconds(outPath) || 15) : 15;
        res.json({ success: true, mediaUrl, mediaType, duration: Math.min(45, Math.max(5, duration)) });
    } catch (error) {
        logger.error('Partner chunk complete error', { error: error.message });
        res.status(500).json({ success: false, message: 'Failed to finalize uploaded media' });
    }
};

exports.createAd = async (req, res) => {
    const file = req.file;
    const discardUpload = () => { if (file) fs.unlink(file.path, () => {}); };
    try {
        const user = currentAnySessionUser(req);
        if (!user) { discardUpload(); return res.status(401).json({ success: false, message: 'Authentication required' }); }

        const b = req.body || {};
        const title = String(b.title || '').trim().slice(0, 255);
        const description = String(b.body || b.description || '').trim().slice(0, 2000);
        if (!title) { discardUpload(); return res.status(400).json({ success: false, message: 'Title is required' }); }
        if (!description) { discardUpload(); return res.status(400).json({ success: false, message: 'Message is required' }); }

        const ctas = sanitizeCtas(b.ctas);
        const linkedProductId = b.productId ? parseInt(b.productId, 10) : null;
        if (linkedProductId) {
            const [pCheck] = await db.execute('SELECT id FROM soko_products WHERE id = ? AND partner_id = ? LIMIT 1', [linkedProductId, user.id]);
            if (!pCheck.length) {
                discardUpload();
                return res.status(400).json({ success: false, message: 'Selected product does not belong to this account.' });
            }
        }

        const startDate = b.start ? new Date(b.start) : new Date(Date.now() + HOUR_MS);
        const endDate = b.end ? new Date(b.end) : new Date(startDate.getTime() + 24 * HOUR_MS);
        if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
            discardUpload();
            return res.status(400).json({ success: false, message: 'End time must be at least 1 hour after start time.' });
        }
        const hours = Math.max(1, Math.ceil((endDate.getTime() - startDate.getTime()) / HOUR_MS));
        const charge = hours * HOURLY_RATE_TZS;

        let videoUrl = '';
        let imageUrl = '';
        let playbackDuration = Math.max(5, Math.min(45, parseInt(b.duration || '15', 10) || 15));
        const preMediaUrl = String(b.uploadedMediaUrl || '').trim();
        if (file) {
            const mediaType = classifyAdMedia(file) || ALLOWED_AD_MEDIA[file.mimetype];
            if (!mediaType) {
                discardUpload();
                return res.status(400).json({ success: false, message: 'Upload MP4, WebM, MOV, JPG, PNG, or WebP.' });
            }
            if (mediaType === 'image' && file.size > MAX_IMAGE_BYTES) {
                discardUpload();
                return res.status(400).json({ success: false, message: 'Image is too large (max 20MB).' });
            }
            const url = `/uploads/ads/${file.filename}`;
            if (mediaType === 'video') {
                videoUrl = url;
                const detected = getMp4DurationSeconds(file.path);
                if (detected && detected > 0) playbackDuration = Math.min(45, detected);
            } else {
                imageUrl = url;
            }
        } else if (preMediaUrl && preMediaUrl.startsWith('/uploads/ads/') && !preMediaUrl.includes('..')) {
            const filePath = path.join(UPLOAD_ROOT, path.basename(preMediaUrl));
            if (fs.existsSync(filePath)) {
                const ext = path.extname(filePath).toLowerCase();
                if (ALLOWED_AD_EXTS[ext] === 'image') {
                    imageUrl = `/uploads/ads/${path.basename(preMediaUrl)}`;
                } else {
                    videoUrl = `/uploads/ads/${path.basename(preMediaUrl)}`;
                    const detected = getMp4DurationSeconds(filePath);
                    if (detected && detected > 0) playbackDuration = Math.min(45, detected);
                }
            }
        }

        const intent = b.intent === 'unpaid' ? 'unpaid' : 'draft';
        const ctaFields = inferCtaFromPrimary(ctas[0], linkedProductId);

        const [ins] = await db.execute(
            `INSERT INTO ads
              (title, description, image_url, video_url, duration, duration_options, price_shilling, reward_bytes,
               sponsor_id, approved, is_active, expires_at, schedule_start, schedule_hours, payment_status,
               ctas_json, product_id, cta_tier, cta_type, cta_label, cta_target, golden_reward_bytes, golden_reward_minutes, created_at)
             VALUES (?, ?, ?, ?, ?, 'custom', ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
            [
                title, description, imageUrl, videoUrl, playbackDuration, charge, 15 * 1024 * 1024,
                user.id, endDate, startDate, hours, intent,
                JSON.stringify(ctas), linkedProductId || null,
                ctaFields.cta_tier, ctaFields.cta_type, ctaFields.cta_label, ctaFields.cta_target,
                ctaFields.golden_reward_bytes, ctaFields.golden_reward_minutes,
            ]
        );

        const [rows] = await db.execute(
            `SELECT a.*, p.name AS product_name, p.price AS product_price, p.stock_qty AS product_stock, p.image_url AS product_image
             FROM ads a LEFT JOIN soko_products p ON p.id = a.product_id WHERE a.id = ? LIMIT 1`,
            [ins.insertId]
        );
        res.json({ success: true, ad: serializePartnerAd(rows[0]), message: 'Advert saved' });
    } catch (error) {
        discardUpload();
        const status = error.statusCode || 500;
        if (status >= 500) logger.error('Partner createAd error', { error: error.message });
        res.status(status).json({ success: false, message: error.message || 'Failed to save advert' });
    }
};

exports.updateAd = async (req, res) => {
    const file = req.file;
    const discardUpload = () => { if (file) fs.unlink(file.path, () => {}); };
    try {
        const user = currentAnySessionUser(req);
        if (!user) { discardUpload(); return res.status(401).json({ success: false, message: 'Authentication required' }); }
        const adId = parseInt(req.params.id, 10);
        const [existingRows] = await db.execute('SELECT * FROM ads WHERE id = ? AND sponsor_id = ? AND deleted_at IS NULL LIMIT 1', [adId, user.id]);
        if (!existingRows.length) {
            discardUpload();
            return res.status(404).json({ success: false, message: 'Advert not found' });
        }
        const existing = existingRows[0];
        const b = req.body || {};
        const title = String(b.title ?? existing.title ?? '').trim().slice(0, 255);
        const description = String(b.body ?? b.description ?? existing.description ?? '').trim().slice(0, 2000);
        if (!title || !description) {
            discardUpload();
            return res.status(400).json({ success: false, message: 'Title and message are required.' });
        }

        const ctas = b.ctas !== undefined ? sanitizeCtas(b.ctas) : parseJsonArray(existing.ctas_json);
        const linkedProductId = b.productId !== undefined ? (b.productId ? parseInt(b.productId, 10) : null) : existing.product_id;
        if (linkedProductId) {
            const [pCheck] = await db.execute('SELECT id FROM soko_products WHERE id = ? AND partner_id = ? LIMIT 1', [linkedProductId, user.id]);
            if (!pCheck.length) {
                discardUpload();
                return res.status(400).json({ success: false, message: 'Selected product does not belong to this account.' });
            }
        }

        const startDate = b.start ? new Date(b.start) : (existing.schedule_start ? new Date(existing.schedule_start) : new Date(Date.now() + HOUR_MS));
        const endDate = b.end ? new Date(b.end) : (existing.expires_at ? new Date(existing.expires_at) : new Date(startDate.getTime() + 24 * HOUR_MS));
        if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
            discardUpload();
            return res.status(400).json({ success: false, message: 'End time must be at least 1 hour after start time.' });
        }
        const hours = Math.max(1, Math.ceil((endDate.getTime() - startDate.getTime()) / HOUR_MS));
        const charge = hours * HOURLY_RATE_TZS;

        let videoUrl = existing.video_url || '';
        let imageUrl = existing.image_url || '';
        let duration = Number(existing.duration || 15);

        if (b.clearMedia === '1' || b.clearMedia === 'true' || b.clearMedia === true) {
            removeAdMedia(videoUrl);
            removeAdMedia(imageUrl);
            videoUrl = '';
            imageUrl = '';
        }

        const preMediaUrl = String(b.uploadedMediaUrl || '').trim();
        if (file) {
            const mediaType = classifyAdMedia(file) || ALLOWED_AD_MEDIA[file.mimetype];
            if (!mediaType) {
                discardUpload();
                return res.status(400).json({ success: false, message: 'Unsupported media file.' });
            }
            if (mediaType === 'image' && file.size > MAX_IMAGE_BYTES) {
                discardUpload();
                return res.status(400).json({ success: false, message: 'Image too large (max 20MB).' });
            }
            removeAdMedia(videoUrl);
            removeAdMedia(imageUrl);
            const url = `/uploads/ads/${file.filename}`;
            if (mediaType === 'video') {
                videoUrl = url;
                imageUrl = '';
                const detected = getMp4DurationSeconds(file.path);
                if (detected && detected > 0) duration = Math.min(45, detected);
            } else {
                imageUrl = url;
                videoUrl = '';
            }
        } else if (preMediaUrl && preMediaUrl.startsWith('/uploads/ads/') && !preMediaUrl.includes('..')) {
            const filePath = path.join(UPLOAD_ROOT, path.basename(preMediaUrl));
            if (fs.existsSync(filePath)) {
                removeAdMedia(videoUrl);
                removeAdMedia(imageUrl);
                const ext = path.extname(filePath).toLowerCase();
                if (ALLOWED_AD_EXTS[ext] === 'image') {
                    imageUrl = `/uploads/ads/${path.basename(preMediaUrl)}`;
                    videoUrl = '';
                } else {
                    videoUrl = `/uploads/ads/${path.basename(preMediaUrl)}`;
                    imageUrl = '';
                    const detected = getMp4DurationSeconds(filePath);
                    if (detected && detected > 0) duration = Math.min(45, detected);
                }
            }
        }

        const alreadyPaid = existing.payment_status === 'paid' || !!existing.paid_at;
        const paymentStatus = alreadyPaid ? 'paid' : (b.intent === 'unpaid' ? 'unpaid' : (existing.payment_status || 'draft'));
        const ctaFields = inferCtaFromPrimary(ctas[0], linkedProductId);

        await db.execute(
            `UPDATE ads
             SET title = ?, description = ?, image_url = ?, video_url = ?, duration = ?,
                 price_shilling = ?, expires_at = ?, schedule_start = ?, schedule_hours = ?,
                 payment_status = ?, ctas_json = ?, product_id = ?,
                 cta_tier = ?, cta_type = ?, cta_label = ?, cta_target = ?,
                 golden_reward_bytes = ?, golden_reward_minutes = ?, updated_at = NOW()
             WHERE id = ? AND sponsor_id = ?`,
            [
                title, description, imageUrl, videoUrl, duration,
                alreadyPaid ? existing.price_shilling : charge, endDate, startDate, hours,
                paymentStatus, JSON.stringify(ctas), linkedProductId || null,
                ctaFields.cta_tier, ctaFields.cta_type, ctaFields.cta_label, ctaFields.cta_target,
                ctaFields.golden_reward_bytes, ctaFields.golden_reward_minutes,
                adId, user.id,
            ]
        );

        const [rows] = await db.execute(
            `SELECT a.*, p.name AS product_name, p.price AS product_price, p.stock_qty AS product_stock, p.image_url AS product_image
             FROM ads a LEFT JOIN soko_products p ON p.id = a.product_id WHERE a.id = ? LIMIT 1`,
            [adId]
        );
        res.json({ success: true, ad: serializePartnerAd(rows[0]), message: 'Advert updated' });
    } catch (error) {
        discardUpload();
        const status = error.statusCode || 500;
        if (status >= 500) logger.error('Partner updateAd error', { error: error.message });
        res.status(status).json({ success: false, message: error.message || 'Failed to update advert' });
    }
};

exports.deleteAd = async (req, res) => {
    try {
        const user = currentAnySessionUser(req);
        if (!user) return res.status(401).json({ success: false, message: 'Authentication required' });
        const adId = parseInt(req.params.id, 10);
        const [result] = await db.execute(
            `UPDATE ads SET deleted_at = NOW(), deleted_by = ?, delete_reason = 'Removed by partner', is_active = 0, updated_at = NOW()
             WHERE id = ? AND sponsor_id = ? AND deleted_at IS NULL`,
            [user.id, adId, user.id]
        );
        if (!result.affectedRows) return res.status(404).json({ success: false, message: 'Advert not found' });
        res.json({ success: true, message: 'Advert deleted' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to delete advert' });
    }
};

exports.payForAd = async (req, res) => {
    try {
        const user = currentAnySessionUser(req);
        if (!user) return res.status(401).json({ success: false, message: 'Authentication required' });
        const adId = parseInt(req.params.id, 10);
        const method = String(req.body?.method || 'mpesa').toLowerCase();
        const rawPhone = String(req.body?.phone || '').trim();

        const [adRows] = await db.execute('SELECT * FROM ads WHERE id = ? AND sponsor_id = ? AND deleted_at IS NULL LIMIT 1', [adId, user.id]);
        if (!adRows.length) return res.status(404).json({ success: false, message: 'Advert not found' });
        const ad = adRows[0];
        if (ad.payment_status === 'paid' || ad.paid_at) {
            return res.json({ success: true, paid: true, ad: serializePartnerAd(ad), message: 'Advert is already paid.' });
        }

        const amount = Math.max(HOURLY_RATE_TZS, Math.round(Number(ad.price_shilling || 0) || (Number(ad.schedule_hours || 24) * HOURLY_RATE_TZS)));
        const partner = await loadPartnerProfile(user.id);
        const partnerApproved = partner?.appStatus === 'approved' || ['admin', 'super_admin'].includes(user.role);

        if (method === 'wallet') {
            const conn = await db.getConnection();
            try {
                await conn.beginTransaction();
                const [wRows] = await conn.execute('SELECT id, balance FROM wallets WHERE user_id = ? FOR UPDATE', [user.id]);
                const bal = Number(wRows?.[0]?.balance || 0);
                if (!wRows.length || bal < amount) {
                    await conn.rollback();
                    return res.status(400).json({ success: false, message: 'Salio la wallet halitoshi. Tumia Mobile Money (ClickPesa).' });
                }
                const after = bal - amount;
                const ref = `WALAD-${adId}-${Date.now().toString(36).toUpperCase()}`;
                await conn.execute('UPDATE wallets SET balance = ?, updated_at = NOW() WHERE id = ?', [after, wRows[0].id]);
                await conn.execute(
                    `INSERT INTO transactions (wallet_id, user_id, transaction_type, amount, balance_before, balance_after, currency, reference_type, reference_id, description, status, processed_at, payment_method, payment_reference, created_at)
                     VALUES (?, ?, 'campaign_charge', ?, ?, ?, 'TZS', 'ad', ?, ?, 'completed', NOW(), 'wallet', ?, NOW())`,
                    [wRows[0].id, user.id, amount, bal, after, adId, `Campaign publish: ${ad.title}`, ref]
                );
                const startMs = ad.schedule_start ? new Date(ad.schedule_start).getTime() : Date.now();
                const endMs = ad.expires_at ? new Date(ad.expires_at).getTime() : Date.now() + DAY_MS;
                const activeNow = partnerApproved && startMs <= Date.now() && endMs > Date.now() ? 1 : 0;
                await conn.execute(
                    `UPDATE ads SET payment_status = 'paid', payment_method = 'wallet', payment_order_reference = ?, paid_at = NOW(), approved = ?, is_active = ?, updated_at = NOW() WHERE id = ?`,
                    [ref, partnerApproved ? 1 : 0, activeNow, adId]
                );
                await conn.commit();
                const [updated] = await db.execute('SELECT * FROM ads WHERE id = ? LIMIT 1', [adId]);
                return res.json({
                    success: true,
                    paid: true,
                    ad: serializePartnerAd(updated[0]),
                    message: partnerApproved ? 'Malipo yamekamilika! Tangazo limechapishwa.' : 'Malipo yamekamilika! Tangazo litawashwa mara ushirika wako utakapothibitishwa.',
                });
            } catch (e) {
                try { await conn.rollback(); } catch {}
                throw e;
            } finally {
                conn.release();
            }
        }

        const intlPhone = normalizeTzPhoneIntl(rawPhone);
        if (!/^255[0-9]{9}$/.test(intlPhone)) {
            return res.status(400).json({ success: false, message: 'Ingiza namba sahihi ya simu ya Tanzania (mfano 07XXXXXXXX).' });
        }

        const orderReference = `PA${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        await db.execute(
            `INSERT INTO clickpesa_transactions (order_reference, user_id, amount, phone, purpose, status, extra_data)
             VALUES (?, ?, ?, ?, 'partner_ad_publish', 'PENDING', ?)`,
            [orderReference, user.id, amount, intlPhone, JSON.stringify({ ad_id: adId, method, partner_approved: partnerApproved })]
        );

        let pushRes;
        try {
            pushRes = await clickpesa.initiateUSSDPush({
                amount,
                phoneNumber: intlPhone,
                orderReference,
            });
        } catch (pushErr) {
            await db.execute(
                'UPDATE clickpesa_transactions SET status = ?, clickpesa_response = ? WHERE order_reference = ?',
                ['FAILED', JSON.stringify({ error: pushErr.message }), orderReference]
            );
            await db.execute(
                'UPDATE ads SET payment_status = "unpaid", payment_method = ?, payment_phone = ?, updated_at = NOW() WHERE id = ?',
                [method, intlPhone, adId]
            );
            return res.status(502).json({
                success: false,
                message: pushErr.response?.data?.message || pushErr.message || 'Imeshindikana kutuma ombi la USSD la ClickPesa.',
            });
        }

        await db.execute(
            'UPDATE clickpesa_transactions SET status = ?, channel = ?, clickpesa_id = ?, clickpesa_response = ? WHERE order_reference = ?',
            [pushRes?.status || 'PROCESSING', pushRes?.channel || method.toUpperCase(), pushRes?.id || null, JSON.stringify(pushRes || {}), orderReference]
        );
        await db.execute(
            'UPDATE ads SET payment_status = "pending", payment_method = ?, payment_phone = ?, payment_order_reference = ?, updated_at = NOW() WHERE id = ?',
            [method, intlPhone, orderReference, adId]
        );

        res.json({
            success: true,
            paid: false,
            orderReference,
            status: pushRes?.status || 'PROCESSING',
            message: 'Ombi la malipo limetumwa kwenye simu yako. Weka PIN kuthibitisha.',
        });
    } catch (error) {
        logger.error('Partner payForAd error', { error: error.message });
        res.status(500).json({ success: false, message: 'Imeshindikana kuanzisha malipo.' });
    }
};

exports.checkPaymentStatus = async (req, res) => {
    try {
        const user = currentAnySessionUser(req);
        if (!user) return res.status(401).json({ success: false, message: 'Authentication required' });
        const orderReference = String(req.params.orderReference || '').trim();
        if (!orderReference) return res.status(400).json({ success: false, message: 'Order reference required' });

        const [txRows] = await db.execute(
            'SELECT * FROM clickpesa_transactions WHERE order_reference = ? AND user_id = ? LIMIT 1',
            [orderReference, user.id]
        );
        if (!txRows.length) return res.status(404).json({ success: false, message: 'Transaction not found' });
        const tx = txRows[0];

        if (tx.processed) {
            return res.json({ success: true, status: 'SUCCESS', paid: true, message: 'Malipo yamethibitishwa!' });
        }

        const result = await clickpesa.queryPaymentStatus(orderReference);
        const paymentData = Array.isArray(result) ? result[0] : (result?.data || result || {});
        const providerStatus = String(paymentData.status || paymentData.paymentStatus || 'PENDING').toUpperCase();

        if (providerStatus === 'SUCCESS' || providerStatus === 'SETTLED') {
            await fulfillOrder(orderReference, {
                amount: paymentData.collectedAmount ?? paymentData.amount ?? tx.amount,
                currency: paymentData.collectedCurrency || paymentData.currency || 'TZS',
                providerRef: paymentData.paymentReference || paymentData.id || null,
            });
            return res.json({ success: true, status: providerStatus, paid: true, message: 'Malipo yamethibitishwa!' });
        }

        if (providerStatus === 'FAILED' || providerStatus === 'CANCELLED' || providerStatus === 'CANCELED') {
            await db.execute('UPDATE clickpesa_transactions SET status = ? WHERE order_reference = ?', [providerStatus, orderReference]);
            await db.execute('UPDATE ads SET payment_status = "failed", updated_at = NOW() WHERE payment_order_reference = ?', [orderReference]);
            return res.json({ success: false, status: providerStatus, paid: false, message: 'Malipo hayajakamilika.' });
        }

        res.json({ success: true, status: providerStatus, paid: false, message: 'Inasubiri uthibitisho wa PIN...' });
    } catch (error) {
        logger.error('Partner checkPaymentStatus error', { error: error.message });
        res.status(500).json({ success: false, message: 'Imeshindikana kukagua hali ya malipo.' });
    }
};

exports.createProduct = async (req, res) => {
    const file = req.file;
    const discardUpload = () => { if (file) fs.unlink(file.path, () => {}); };
    try {
        const user = currentAnySessionUser(req);
        if (!user) { discardUpload(); return res.status(401).json({ success: false, message: 'Authentication required' }); }

        const b = req.body || {};
        const name = String(b.name || '').trim().slice(0, 255);
        if (!name) { discardUpload(); return res.status(400).json({ success: false, message: 'Product name is required.' }); }

        const price = Math.max(0, Number(b.price || 0));
        const stock = Math.max(0, parseInt(b.stock ?? b.stock_qty ?? '0', 10) || 0);
        const category = String(b.category || 'other').trim().slice(0, 80);
        const sku = String(b.sku || '').trim().slice(0, 64) || null;
        const link = String(b.link || '').trim().slice(0, 500);
        if (link && !isValidHttpUrl(link)) {
            discardUpload();
            return res.status(400).json({ success: false, message: 'Product link must start with http:// or https://' });
        }
        const desc = String(b.desc || b.description || '').trim().slice(0, 1000) || null;
        const status = VALID_PROD_STATUS.has(b.status) ? b.status : 'active';

        const partner = await loadPartnerProfile(user.id);
        const partnerApproved = partner?.appStatus === 'approved' || ['admin', 'super_admin'].includes(user.role);
        const isActive = status === 'active' && partnerApproved ? 1 : 0;

        let imageUrl = null;
        if (file) {
            imageUrl = `/uploads/soko/${file.filename}`;
        }

        const [ins] = await db.execute(
            `INSERT INTO soko_products
             (partner_id, name, description, category, sku, price, stock_qty, product_link, status, image_url, is_active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
            [user.id, name, desc, category || 'other', sku, price, stock, link || null, status, imageUrl, isActive]
        );
        const [rows] = await db.execute('SELECT * FROM soko_products WHERE id = ? LIMIT 1', [ins.insertId]);
        res.json({ success: true, product: serializeProduct(rows[0]), message: 'Product saved' });
    } catch (error) {
        discardUpload();
        logger.error('Partner createProduct error', { error: error.message });
        res.status(500).json({ success: false, message: 'Failed to save product' });
    }
};

exports.updateProduct = async (req, res) => {
    const file = req.file;
    const discardUpload = () => { if (file) fs.unlink(file.path, () => {}); };
    try {
        const user = currentAnySessionUser(req);
        if (!user) { discardUpload(); return res.status(401).json({ success: false, message: 'Authentication required' }); }

        const prodId = parseInt(req.params.id, 10);
        const [existingRows] = await db.execute('SELECT * FROM soko_products WHERE id = ? AND partner_id = ? LIMIT 1', [prodId, user.id]);
        if (!existingRows.length) {
            discardUpload();
            return res.status(404).json({ success: false, message: 'Product not found' });
        }
        const existing = existingRows[0];
        const b = req.body || {};

        const name = String(b.name ?? existing.name ?? '').trim().slice(0, 255);
        if (!name) { discardUpload(); return res.status(400).json({ success: false, message: 'Product name is required.' }); }
        const price = b.price !== undefined ? Math.max(0, Number(b.price)) : Number(existing.price || 0);
        const stock = (b.stock !== undefined || b.stock_qty !== undefined)
            ? Math.max(0, parseInt(b.stock ?? b.stock_qty ?? '0', 10) || 0)
            : Number(existing.stock_qty || 0);
        const category = String(b.category ?? existing.category ?? 'other').trim().slice(0, 80);
        const sku = b.sku !== undefined ? (String(b.sku).trim().slice(0, 64) || null) : existing.sku;
        const link = b.link !== undefined ? String(b.link).trim().slice(0, 500) : (existing.product_link || '');
        if (link && !isValidHttpUrl(link)) {
            discardUpload();
            return res.status(400).json({ success: false, message: 'Product link must start with http:// or https://' });
        }
        const desc = b.desc !== undefined || b.description !== undefined
            ? (String(b.desc ?? b.description ?? '').trim().slice(0, 1000) || null)
            : existing.description;
        const status = VALID_PROD_STATUS.has(b.status) ? b.status : (existing.status || 'active');

        const partner = await loadPartnerProfile(user.id);
        const partnerApproved = partner?.appStatus === 'approved' || ['admin', 'super_admin'].includes(user.role);
        const isActive = status === 'active' && partnerApproved ? 1 : 0;

        let imageUrl = existing.image_url || null;
        if (b.clearImage === '1' || b.clearImage === 'true' || b.clearImage === true) {
            imageUrl = null;
        }
        if (file) {
            imageUrl = `/uploads/soko/${file.filename}`;
        }

        await db.execute(
            `UPDATE soko_products
             SET name = ?, description = ?, category = ?, sku = ?, price = ?, stock_qty = ?, product_link = ?, status = ?, image_url = ?, is_active = ?, updated_at = NOW()
             WHERE id = ? AND partner_id = ?`,
            [name, desc, category, sku, price, stock, link || null, status, imageUrl, isActive, prodId, user.id]
        );
        const [rows] = await db.execute('SELECT * FROM soko_products WHERE id = ? LIMIT 1', [prodId]);
        res.json({ success: true, product: serializeProduct(rows[0]), message: 'Product updated' });
    } catch (error) {
        discardUpload();
        logger.error('Partner updateProduct error', { error: error.message });
        res.status(500).json({ success: false, message: 'Failed to update product' });
    }
};

exports.deleteProduct = async (req, res) => {
    try {
        const user = currentAnySessionUser(req);
        if (!user) return res.status(401).json({ success: false, message: 'Authentication required' });
        const prodId = parseInt(req.params.id, 10);
        const [result] = await db.execute('DELETE FROM soko_products WHERE id = ? AND partner_id = ?', [prodId, user.id]);
        if (!result.affectedRows) return res.status(404).json({ success: false, message: 'Product not found' });
        res.json({ success: true, message: 'Product deleted' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to delete product' });
    }
};

exports.currentAnySessionUser = currentAnySessionUser;
