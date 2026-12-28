// controllers/hotspotController.js - SASHA URIASISHI KAMILI
const db = require('../config/database');
const crypto = require('crypto');
const mikrotikService = require('../utils/mikrotik');
const bcrypt = require('bcryptjs');
const { extendUserPackage } = require('../utils/packageEntitlement');
const Campaign = require('../models/Campaign');
const {
    LIVE_AD_SQL,
    MAX_DAILY_AD_REWARD_BYTES,
    AD_COOLDOWN_MINUTES,
    PREPARING_NEW_ADS_MESSAGE,
    buildAdRecommendationWindow
} = require('../utils/adPolicy');
const { claimPendingGrants } = require('../utils/pendingGrants');
const { currentPortalIdentity } = require('../utils/hotspotLogout');
const portalRouterIdentity = require('../utils/portalRouterIdentity');
const { resolveEffectiveAdDuration } = require('../utils/mediaDuration');
const { findOrCreateQuickPortalCustomer } = require('../utils/portalQuickCustomer');
const { checkDeviceAccountLimit, recordDeviceAccountBinding } = require('../utils/deviceAccountLimit');

// Utility functions
function normalizePhoneNumber(raw) {
    if (!raw) return null;
    let phone = String(raw).trim().replace(/[\s\-\(\)]/g, '');
    if (phone.startsWith('+')) {
        phone = phone.substring(1);
    }
    // Tanzania: 255XXXXXXXXX -> 0XXXXXXXXX
    if (phone.startsWith('255') && phone.length === 12) {
        phone = '0' + phone.substring(3);
    }
    // 7XXXXXXXX (9 digits) -> 07XXXXXXXX
    if (/^7[0-9]{8}$/.test(phone)) {
        phone = '0' + phone;
    }
    // 6XXXXXXXX (9 digits) -> 06XXXXXXXX (some networks)
    if (/^6[0-9]{8}$/.test(phone)) {
        phone = '0' + phone;
    }
    return phone;
}

function formatRemainingTime(seconds) {
    if (seconds <= 0) return 'Hakuna muda uliobaki';
    
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    
    if (days > 0) return `${days} siku ${hours} masaa`;
    if (hours > 0) return `${hours} masaa ${minutes} dakika`;
    if (minutes > 0) return `${minutes} dakika`;
    return 'Chini ya dakika moja';
}

// Normalize and validate a MAC address (returns null when invalid)
function normalizeMAC(raw) {
    if (!raw) return null;
    const cleaned = String(raw).trim().toUpperCase().replace(/-/g, ':');
    return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(cleaned) ? cleaned : null;
}

function normalizeClientIP(value) {
    return String(value || '').trim().replace(/^::ffff:/i, '').toLowerCase();
}

function getCurrentPortalTarget(req) {
    const identity = currentPortalIdentity(req);
    if (!identity) return null;
    const mac = normalizeMAC(identity.mac);
    return mac ? { ...identity, mac } : null;
}

function getCandidateHotspotIPs(req, primaryIP) {
    const ips = new Set();
    const normPrimary = normalizeClientIP(primaryIP);
    if (normPrimary) ips.add(normPrimary);
    const aliases = Array.isArray(req?.session?.hotspotClientAliases)
        ? req.session.hotspotClientAliases
        : [];
    for (const alias of aliases) {
        const norm = normalizeClientIP(alias);
        if (norm) ips.add(norm);
    }
    return ips;
}

async function bindCustomerPortalDevice(executor, userId, mac, routerID, { markFreeUsed = false } = {}) {
    if (!executor || !userId || !mac || !routerID) return;
    const cleanMac = normalizeMAC(mac);
    if (!cleanMac) return;
    const cleanHex = cleanMac.replace(/[^0-9A-F]/gi, '').toLowerCase();
    await executor.execute(
        `UPDATE users
         SET mac_address = NULL, portal_connect_until = NULL, portal_connect_router_id = NULL
         WHERE REPLACE(REPLACE(LOWER(mac_address), ':', ''), '-', '') = ? AND id <> ?`,
        [cleanHex, userId]
    );
    if (markFreeUsed) {
        await executor.execute(
            'UPDATE users SET mac_address = ?, last_router_id = ?, last_free_used = COALESCE(last_free_used, NOW()), updated_at = NOW() WHERE id = ?',
            [cleanMac, routerID, userId]
        );
    } else {
        await executor.execute(
            'UPDATE users SET mac_address = ?, last_router_id = ?, updated_at = NOW() WHERE id = ?',
            [cleanMac, routerID, userId]
        );
    }
    await recordDeviceAccountBinding(executor, { mac: cleanMac, userId });
}

// Get real client MAC address from various sources.
// Never invent a MAC: an invented MAC can never be authorised on the router.
function getRealClientMAC(req) {
    if (req.query.mac) {
        const m = normalizeMAC(req.query.mac);
        if (m) return m;
    }
    
    if (req.headers['x-client-mac']) {
        const m = normalizeMAC(req.headers['x-client-mac']);
        if (m) return m;
    }
    
    if (req.headers['user-agent'] && req.headers['user-agent'].includes('mac=')) {
        const match = req.headers['user-agent'].match(/mac=([A-F0-9:]+)/i);
        if (match) {
            const m = normalizeMAC(match[1]);
            if (m) return m;
        }
    }
    
    return null;
}

// Only return routers that actually exist and are active. A stale or
// fabricated id (e.g. ROUTER_DEFAULT) must not be written to the user row.
async function resolveRegisteredRouter(routerID) {
    if (!routerID) return null;
    try {
        const [rows] = await db.execute(
            'SELECT router_id FROM mikrotiks WHERE router_id = ? AND is_active = 1',
            [routerID]
        );
        return rows.length > 0 ? rows[0].router_id : null;
    } catch (_) {
        return null;
    }
}

// Get real location from router information
async function getRealLocation(routerID) {
    if (!routerID) return 'Tanzania';
    try {
        const [routers] = await db.execute(
            `SELECT COALESCE(l.name, m.router_name, 'Tanzania') AS location
             FROM mikrotiks m
             LEFT JOIN locations l ON m.location_id = l.id
             WHERE m.router_id = ?`,
            [routerID]
        );
        
        if (routers.length > 0) {
            return routers[0].location;
        }
        
        if (routerID.includes('DAR')) return 'Dar es Salaam';
        if (routerID.includes('ARUSHA')) return 'Arusha';
        if (routerID.includes('MWANZA')) return 'Mwanza';
        if (routerID.includes('MBEYA')) return 'Mbeya';
        if (routerID.includes('DODOMA')) return 'Dodoma';
        
        return 'Tanzania';
    } catch (error) {
        console.error('❌ Location detection error:', error);
        return 'Tanzania';
    }
}

// Get router id from the captive-portal redirect / header / session.
// Callers must validate it with resolveRegisteredRouter before persisting.
function getRealRouterID(req) {
    return req.query.routerID || req.query.routerid || req.query.router_id ||
        req.headers['x-router-id'] || req.session?.routerID || null;
}

// Get real SSID
function getRealSSID(req) {
    if (req.query.ssidshow || req.query.ssid) {
        return req.query.ssidshow || req.query.ssid;
    }
    
    if (req.headers['x-ssid']) {
        return req.headers['x-ssid'];
    }
    
    return 'HotBando WiFi';
}

function secondsUntilMidnight() {
    const now = new Date();
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0));
    return Math.floor((next - now) / 1000);
}

// Each ad can carry its own reward. When an ad has no reward configured we
// fall back to the platform default (ad_watch_reward_mb) so a customer is
// never shown "0 MB" for a valid ad.
async function resolveAdRewardBytes(ad) {
    const configured = Number(ad && ad.reward_bytes) || 0;
    if (configured > 0) return configured;
    try {
        const [rows] = await db.execute(
            'SELECT setting_value FROM system_settings WHERE setting_key = "ad_watch_reward_mb"'
        );
        const fallbackMB = rows.length > 0 ? parseFloat(rows[0].setting_value) : 15;
        return Math.max(0, Math.round((Number.isFinite(fallbackMB) ? fallbackMB : 15) * 1024 * 1024));
    } catch (err) {
        console.warn('⚠️ Could not read ad_watch_reward_mb:', err.message);
        return 15 * 1024 * 1024;
    }
}

// Controller methods
const hotspotController = {
    // Process user login - REAL DEVICE INTEGRATION
    async loginUser(req, res) {
        try {
            const { phone_number, password } = req.body;
            const errors = {};
            const normalizedPhone = normalizePhoneNumber(phone_number);
            
            console.log('🔐 REAL Login attempt:', { 
                phone_number, 
                normalizedPhone,
                mac: req.session.mac,
                router: req.session.routerID
            });
            
            if (!normalizedPhone || !/^0[0-9]{9}$/.test(normalizedPhone)) {
                errors.phone_number = 'Namba ya simu sio sahihi.';
            }
            
            if (!password || password.length < 4) {
                errors.password = 'Neno la siri linahitajika.';
            }
            
            if (Object.keys(errors).length > 0) {
                return res.status(400).json({ error: Object.values(errors)[0] });
            }
            
            let [users] = await db.execute(
                'SELECT * FROM users WHERE phone_number = ? AND role = "customer" AND is_active = 1',
                [normalizedPhone]
            );
            if (users.length === 0 && phone_number) {
                // Try original as well for backward compatibility
                [users] = await db.execute(
                    'SELECT * FROM users WHERE phone_number = ? AND role = "customer" AND is_active = 1',
                    [phone_number]
                );
            }
            
            if (users.length === 0) {
                // Dummy bcrypt to prevent timing side-channel
                try {
                    await bcrypt.compare('dummy-notreal', '$2a$12$HHmZsTRUdzYLIi3.d4hcG.1zFdGs0xpq8e6kSf/GEo80N5nUULjyC');
                } catch (_) {}
                return res.status(400).json({ error: 'Neno la siri au namba ya simu si sahihi.' });
            }
            
            const user = users[0];
            
            let isPasswordValid = false;
            try {
                isPasswordValid = await bcrypt.compare(password, user.password);
            } catch (e) {
                console.error('❌ bcrypt.compare error:', e.message);
                return res.status(400).json({ error: 'Neno la siri au namba ya simu si sahihi.' });
            }
            if (!isPasswordValid) {
                return res.status(400).json({ error: 'Neno la siri au namba ya simu si sahihi.' });
            }
            
            const currentIP = req.ip;
            let currentIdentity = req.session.portalIdentityVerified === true &&
                normalizeClientIP(req.session.portalClientIP) === normalizeClientIP(currentIP);
            let currentRouterID = currentIdentity
                ? await resolveRegisteredRouter(req.session.routerID)
                : null;
            let currentMAC = currentIdentity ? normalizeMAC(req.session.mac) : null;

            // Fallback live router verification on login if client reached login directly
            // behind a registered HotBando router NAT before /session completed.
            if (!currentIdentity || !currentRouterID || !currentMAC) {
                const candidateRouter = await resolveRegisteredRouter(
                    req.body.router_id || req.body.routerID || req.session.routerID || await portalRouterIdentity.findRouterByObservedPublicIpAsync(currentIP).catch(() => null)
                );
                if (candidateRouter) {
                    const liveMac = await mikrotikService.resolveClientMAC(candidateRouter, currentIP).catch(() => null);
                    const normalizedLiveMac = normalizeMAC(liveMac);
                    if (normalizedLiveMac) {
                        currentIdentity = true;
                        currentRouterID = candidateRouter;
                        currentMAC = normalizedLiveMac;
                    }
                }
            }

            const currentLocation = currentRouterID ? await getRealLocation(currentRouterID) : null;
            // Account history may be retained in the database, but it is not
            // current-device evidence and must never authorize this login.
            const bindMAC = currentMAC || null;
            const bindRouter = currentRouterID || null;

            if (currentIdentity && bindMAC && bindRouter) {
                const limitCheck = await checkDeviceAccountLimit(db, {
                    mac: bindMAC,
                    userId: user.id,
                    phoneNumber: user.phone_number
                });
                if (!limitCheck.allowed) {
                    return res.status(400).json({ error: limitCheck.message });
                }
                const cleanHex = bindMAC.replace(/[^0-9A-F]/gi, '').toLowerCase();
                await db.execute(
                    `UPDATE users
                     SET mac_address = NULL, portal_connect_until = NULL, portal_connect_router_id = NULL
                     WHERE REPLACE(REPLACE(LOWER(mac_address), ':', ''), '-', '') = ? AND id <> ?`,
                    [cleanHex, user.id]
                );
                await db.execute(
                    `UPDATE users SET mac_address = ?, last_router_id = ?, location = ?, ip_address = ?, updated_at = NOW() WHERE id = ?`,
                    [bindMAC, bindRouter, currentLocation, currentIP, user.id]
                );
                await recordDeviceAccountBinding(db, { mac: bindMAC, userId: user.id, phoneNumber: user.phone_number });
            }

            if (bindRouter && await claimPendingGrants(db, user.id)) {
                const [fresh] = await db.execute('SELECT * FROM users WHERE id = ?', [user.id]);
                if (fresh.length > 0) Object.assign(user, fresh[0]);
            }
            
            const savedHotspotClientIP = req.session.hotspotClientIP || null;
            const savedHotspotAliases = Array.isArray(req.session.hotspotClientAliases) ? req.session.hotspotClientAliases : [];
            const savedSsidShow = req.session.ssidshow || getRealSSID(req);
            await new Promise((resolve, reject) => {
                req.session.regenerate((err) => {
                    if (err) reject(err);
                    else resolve();
                });
            });
            const { password: _pw, ...safeUser } = user;
            req.session.hotbando_user = {
                ...safeUser, 
                mac_address: bindMAC,
                last_router_id: bindRouter,
                location: currentLocation,
                ip_address: currentIP
            };
            req.session.mac = bindMAC;
            req.session.routerID = bindRouter;
            req.session.location = currentLocation;
            req.session.onWifi = !!(currentIdentity && bindMAC && bindRouter);
            req.session.portalIdentityVerified = !!(currentIdentity && bindMAC && bindRouter);
            req.session.portalClientIP = req.session.portalIdentityVerified ? normalizeClientIP(currentIP) : null;
            req.session.hotspotClientIP = req.session.portalIdentityVerified ? (savedHotspotClientIP || normalizeClientIP(currentIP)) : null;
            req.session.hotspotClientAliases = req.session.portalIdentityVerified ? savedHotspotAliases : [];
            req.session.ssidshow = savedSsidShow;
            
            console.log(`✅ REAL User ${user.name} logged in (awaiting dashboard view / explicit connect):`, {
                mac: bindMAC,
                router: bindRouter,
                onWifi: req.session.onWifi
            });

            return res.json({
                success: true,
                onWifi: req.session.onWifi,
                identityStatus: req.session.portalIdentityVerified ? 'verified' : 'unverified',
                routerID: bindRouter || '',
                mac: bindMAC || '',
                ssidshow: req.session.ssidshow || '',
                location: currentLocation || 'Tanzania',
                user: req.session.hotbando_user
            });
            
        } catch (error) {
            console.error('❌ REAL Login error:', error);
            return res.status(500).json({ error: 'Tatizo limetokea. Tafadhali jaribu tena.' });
        }
    },
    
    // Process user registration - REAL DEVICE INFO
    async register(req, res) {
        try {
            const { name, phone_number, password } = req.body;
            const password_confirm = req.body.password_confirm || req.body.passwordConfirm || req.body.password_confirmation;
            const errors = {};
            const normalizedPhone = normalizePhoneNumber(phone_number);
            
            console.log('👤 REAL Registration attempt:', { 
                name, 
                phone_number,
                normalizedPhone,
                mac: req.session.mac
            });
            
            if (!name || name.length < 3 || name.length > 255) {
                errors.name = 'Jina linapaswa kuwa na herufi kati ya 3 hadi 255.';
            }
            
            if (!normalizedPhone || !/^0[0-9]{9}$/.test(normalizedPhone)) {
                errors.phone_number = 'Namba ya simu inapaswa kuwa na tarakimu 10 na kuanza na 0.';
            }
            
            if (!password || password.length < 6) {
                errors.password = 'Neno siri linapaswa kuwa na angalau tarakimu 6.';
            }
            
            if (password !== password_confirm) {
                errors.password_confirm = 'Neno siri hazifanani.';
            }
            
            if (Object.keys(errors).length > 0) {
                return res.status(400).json({ error: Object.values(errors)[0] });
            }
            
            let [existingUsers] = await db.execute(
                'SELECT id, is_active, verification_code FROM users WHERE phone_number = ? AND role = "customer"',
                [normalizedPhone]
            );
            if (existingUsers.length === 0 && phone_number) {
                [existingUsers] = await db.execute(
                    'SELECT id, is_active, verification_code FROM users WHERE phone_number = ? AND role = "customer"',
                    [phone_number]
                );
            }
            
            const quickGuestRow = existingUsers.find(u => u.verification_code === 'QUICK');
            if (existingUsers.length > 0 && !quickGuestRow) {
                return res.status(400).json({ error: 'Namba hii ya simu imesajiliwa tayari. Tafadhali ingia au tumia namba tofauti.' });
            }
            
            const hashedPassword = await bcrypt.hash(password, 12);
            
            let currentIdentity = req.session.portalIdentityVerified === true &&
                normalizeClientIP(req.session.portalClientIP) === normalizeClientIP(req.ip);
            let routerID = currentIdentity ? await resolveRegisteredRouter(req.session.routerID) : null;
            let clientMAC = currentIdentity ? normalizeMAC(req.session.mac) : null;
            if (!currentIdentity || !routerID || !clientMAC) {
                const candidateRouter = await resolveRegisteredRouter(
                    req.body.router_id || req.body.routerID || req.session.routerID || await portalRouterIdentity.findRouterByObservedPublicIpAsync(req.ip).catch(() => null)
                );
                if (candidateRouter) {
                    const liveMac = await mikrotikService.resolveClientMAC(candidateRouter, req.ip).catch(() => null);
                    const normalizedLiveMac = normalizeMAC(liveMac);
                    if (normalizedLiveMac) {
                        currentIdentity = true;
                        routerID = candidateRouter;
                        clientMAC = normalizedLiveMac;
                    }
                }
            }
            const location = routerID ? await getRealLocation(routerID) : (req.session.location || null);
            const clientIP = req.ip || null;
            
            // New registrations start with 0 free bytes: internet access is unlocked
            // only by buying a package, redeeming a voucher, or watching an ad.
            const freeBytes = 0;

            if (clientMAC) {
                const limitCheck = await checkDeviceAccountLimit(db, {
                    mac: clientMAC,
                    userId: quickGuestRow?.id || null,
                    phoneNumber: normalizedPhone
                });
                if (!limitCheck.allowed) {
                    return res.status(400).json({ error: limitCheck.message });
                }
                const cleanHex = clientMAC.replace(/[^0-9A-F]/gi, '').toLowerCase();
                await db.execute(
                    `UPDATE users
                     SET mac_address = NULL, portal_connect_until = NULL, portal_connect_router_id = NULL
                     WHERE REPLACE(REPLACE(LOWER(mac_address), ':', ''), '-', '') = ?`,
                    [cleanHex]
                );
            }

            const now = new Date();
            let targetUserId;
            if (quickGuestRow) {
                await db.execute(
                    `UPDATE users
                     SET name = ?, password = ?, mac_address = ?, location = COALESCE(?, location), last_router_id = COALESCE(?, last_router_id), ip_address = ?, verification_code = NULL, updated_at = ?
                     WHERE id = ?`,
                    [name, hashedPassword, clientMAC, location, routerID, clientIP, now, quickGuestRow.id]
                );
                targetUserId = quickGuestRow.id;
            } else {
                const [result] = await db.execute(
                    `INSERT INTO users
                    (name, phone_number, password, role, package, mac_address, location, last_router_id, ip_address, moneyspent, usage_start, usage_until, free_bytes, last_free_used, is_active, created_at, updated_at)
                    VALUES (?, ?, ?, "customer", "KARIBU HOT BANDO", ?, ?, ?, ?, 0, NULL, NULL, ?, NULL, 1, ?, ?)`,
                    [name, normalizedPhone, hashedPassword, clientMAC, location, routerID, clientIP, freeBytes, now, now]
                );
                targetUserId = result.insertId;
            }
            if (clientMAC && targetUserId) {
                await recordDeviceAccountBinding(db, { mac: clientMAC, userId: targetUserId, phoneNumber: normalizedPhone });
            }
            
            const [newUsers] = await db.execute(
                'SELECT * FROM users WHERE id = ?',
                [targetUserId]
            );
            
            const user = newUsers[0];
            const savedHotspotClientIP = req.session.hotspotClientIP || null;
            const savedHotspotAliases = Array.isArray(req.session.hotspotClientAliases) ? req.session.hotspotClientAliases : [];
            const savedSsidShow = req.session.ssidshow || getRealSSID(req);
            await new Promise((resolve, reject) => {
                req.session.regenerate((err) => {
                    if (err) reject(err);
                    else resolve();
                });
            });
            const { password: _pw, ...safeRegUser } = user;
            req.session.hotbando_user = safeRegUser;
            req.session.mac = clientMAC;
            req.session.routerID = routerID;
            req.session.location = location;
            req.session.onWifi = !!(currentIdentity && routerID && clientMAC);
            req.session.portalIdentityVerified = !!(currentIdentity && routerID && clientMAC);
            req.session.portalClientIP = req.session.portalIdentityVerified ? normalizeClientIP(req.ip) : null;
            req.session.hotspotClientIP = req.session.portalIdentityVerified ? (savedHotspotClientIP || normalizeClientIP(req.ip)) : null;
            req.session.hotspotClientAliases = req.session.portalIdentityVerified ? savedHotspotAliases : [];
            req.session.ssidshow = savedSsidShow;
            
            console.log(`✅ REAL New user registered:`, {
                name,
                phone: normalizedPhone,
                mac: clientMAC,
                router: routerID,
                onWifi: req.session.onWifi,
                freeBytes: freeBytes
            });
            
            const routerConnected = false;

            return res.json({
                success: true,
                routerConnected,
                onWifi: req.session.onWifi,
                identityStatus: req.session.portalIdentityVerified ? 'verified' : 'unverified',
                mac: clientMAC || '',
                routerID: routerID || '',
                ssidshow: req.session.ssidshow || '',
                location: location || 'Tanzania',
                freeBytes,
                user: safeRegUser
            });
            
        } catch (error) {
            console.error('❌ REAL Registration error:', error);
            if (error && (error.code === 'ER_DUP_ENTRY' || error.errno === 1062)) {
                return res.status(400).json({ error: 'Namba hii ya simu imesajiliwa tayari. Tafadhali ingia au tumia namba tofauti.' });
            }
            return res.status(500).json({ error: 'Tatizo limetokea wakati wa usajili. Tafadhali jaribu tena.' });
        }
    },
    
    // Connect to internet - REAL ROUTER CONNECTION
    async connect(req, res) {
        try {
            const user = req.session.hotbando_user;
            if (!user) {
                return res.json({ 
                    success: false, 
                    message: 'Umelazimika kuingia kwenye akaunti yako.' 
                });
            }
            
            // A captive portal redirect on another registered router carries
            // the current station MAC. Prefer it over the account's previous
            // router binding so an existing login can roam between hotspots.
            const currentIdentity = req.session.portalIdentityVerified === true &&
                normalizeClientIP(req.session.portalClientIP) === normalizeClientIP(req.ip);
            let routerID = currentIdentity ? await resolveRegisteredRouter(req.session.routerID) : null;
            const mac = currentIdentity ? normalizeMAC(req.session.mac) : null;
            if (!mac || !routerID) {
                return res.json({
                    success: false,
                    message: 'Kifaa hiki hakionekani kwenye Mtandao wa HotBando. Tafadhali unganishe kwenye WiFi ya HotBando kisha ujaribu tena.'
                });
            }

            // First connection starts the countdown for packages gifted by a friend.
            await claimPendingGrants(db, user.id);

            // Refresh from DB so ad rewards / vouchers credited after login
            // are reflected even if the session copy is stale.
            try {
                const [fresh] = await db.execute('SELECT * FROM users WHERE id = ?', [user.id]);
                if (fresh.length > 0) {
                    const { password: _p, ...safe } = fresh[0];
                    req.session.hotbando_user = safe;
                    Object.assign(user, safe);
                }
            } catch (_) { /* keep session copy */ }

            const now = new Date();
            let uptime = 0;
            let bytes = 0;
            let connectionType = 'none';
            
            const usageUntil = user.usage_until ? new Date(user.usage_until) : null;
            if (usageUntil && usageUntil > now) {
                uptime = Math.max(0, (usageUntil - now) / 1000);
                connectionType = 'premium';
            } else if (Number(user.free_bytes) > 0) {
                bytes = Number(user.free_bytes);
                connectionType = 'free';
            } else {
                return res.json({ 
                    success: false, 
                    message: 'Hakuna data iliyobaki. Tafadhali nunua kifurushi au tazama matangazo.' 
                });
            }
            
            // Persist the device binding BEFORE talking to the router so RADIUS
            // MAC authentication and future reconnects can find this customer
            // even when the RouterOS API is temporarily unreachable.
            try {
                await bindCustomerPortalDevice(db, user.id, mac, routerID, { markFreeUsed: true });
                req.session.mac = mac;
                req.session.routerID = routerID;
                req.session.hotbando_user.mac_address = mac;
                req.session.hotbando_user.last_router_id = routerID;
            } catch (bindError) {
                console.warn('⚠️ Could not persist device binding:', bindError.message);
            }

            let routerSuccess = false;
            let routerMessage = '';
            
            try {
                const preserveBytes = (uptime === 0 && bytes > 0);
                routerSuccess = await mikrotikService.addUserToRouter(mac, routerID, uptime, bytes, preserveBytes);
                routerMessage = routerSuccess ? 
                    'Imefanikiwa kunganishwa kwenye mtandao!' : 
                    'Imeshindikana kuunganisha kwenye router.';
                
                console.log(`🔗 REAL Router connection:`, {
                    user: user.name,
                    mac: mac,
                    router: routerID,
                    type: connectionType,
                    success: routerSuccess
                });
                
            } catch (routerError) {
                console.error('❌ REAL Router connection error:', routerError.message);
                routerSuccess = false;
                routerMessage = 'Imeshindikana kuunganisha kwenye router.';
            }
            
            res.json({ 
                success: routerSuccess,
                message: routerSuccess ? 
                    'Imefanikiwa kunganishwa kwenye mtandao! Sasa unaweza kutumia internet.' : 
                    'Imeshindikana kuunganishwa kwenye mtandao. Tafadhali jaribu tena.',
                type: connectionType,
                uptime,
                bytes,
                routerConnected: routerSuccess,
                mac: routerSuccess ? mac : null,
                routerID: routerSuccess ? routerID : null
            });
            
        } catch (error) {
            console.error('❌ REAL Connect error:', error);
            res.json({ 
                success: false, 
                message: 'Imeshindikana kuunganishwa kwenye mtandao.',
                type: 'error'
            });
        }
    },
    
    // Get random ad - SASHA URIASISHI KWA VIDEO ADS
    async getAd(req, res) {
        try {
            const user = req.session.hotbando_user;
            if (!user) {
                return res.json({ 
                    success: false, 
                    message: 'Umelazimika kuingia kwenye akaunti yako.' 
                });
            }
            
            const [todayViews] = await db.execute(
                'SELECT COUNT(*) as count FROM ad_views WHERE user_id = ? AND DATE(created_at) = CURDATE()',
                [user.id]
            );
            
            const [adLimitSetting] = await db.execute(
                'SELECT setting_value FROM system_settings WHERE setting_key = "daily_ad_limit"'
            );
            const dailyAdLimit = adLimitSetting.length > 0 ? parseInt(adLimitSetting[0].setting_value) : 8;
            
            if (todayViews[0].count >= dailyAdLimit) {
                return res.json({ 
                    success: false, 
                    adsWatchedToday: todayViews[0].count,
                    adsRemaining: 0,
                    resetIn: secondsUntilMidnight(),
                    message: 'Umeshazidi kiasi cha matangazo leo. Jaribu kesho tena.' 
                });
            }
            
            let ads = [];

            // The SPA lets the customer choose an ad from the list. Start that
            // specific ad so completeAd() can verify it was actually served.
            const requestedAdId = parseInt(req.query.ad_id || req.body?.ad_id, 10);
            if (requestedAdId) {
                const [requestedAds] = await db.execute(
                    `SELECT * FROM ads WHERE id = ? AND ${LIVE_AD_SQL} LIMIT 1`,
                    [requestedAdId]
                );
                ads = requestedAds;
                if (ads.length === 0) {
                    return res.json({
                        success: false,
                        adsWatchedToday: todayViews[0].count,
                        adsRemaining: Math.max(0, dailyAdLimit - todayViews[0].count),
                        message: 'Tangazo hilo halipo au halijaidhinishwa.'
                    });
                }
            } else {
                // PREFER VIDEO ADS FIRST
                const [videoAds] = await db.execute(
                    `SELECT * FROM ads WHERE ${LIVE_AD_SQL} AND video_url IS NOT NULL AND video_url != "" ORDER BY RAND() LIMIT 1`
                );

                ads = videoAds;

                // If no video ads, get any ad
                if (ads.length === 0) {
                    const [allAds] = await db.execute(
                        `SELECT * FROM ads WHERE ${LIVE_AD_SQL} ORDER BY RAND() LIMIT 1`
                    );
                    ads = allAds;
                }
            }
            
            if (ads.length === 0) {
                return res.json({ 
                    success: false, 
                    adsWatchedToday: todayViews[0].count,
                    adsRemaining: Math.max(0, dailyAdLimit - todayViews[0].count),
                    message: 'Hakuna matangazo yanayopatikana kwa sasa.' 
                });
            }
            
            const ad = ads[0];
            const rewardBytes = await resolveAdRewardBytes(ad);
            const rewardMB = Math.round(rewardBytes / (1024 * 1024));
            const { effectiveDuration } = resolveEffectiveAdDuration(ad);
            
            const startToken = crypto.randomUUID();
            // Server-side start tracking: record when this ad was served.
            // completeAd will verify enough wall-clock time has passed.
            req.session.ad_start = {
                ad_id: ad.id,
                started_at: Date.now(),
                token: startToken
            };
            
            res.json({ 
                success: true, 
                adsWatchedToday: todayViews[0].count,
                adsRemaining: Math.max(0, dailyAdLimit - todayViews[0].count),
                resetIn: secondsUntilMidnight(),
                start_token: startToken,
                ad: {
                    id: ad.id,
                    title: ad.title,
                    description: ad.description,
                    image_url: ad.image_url,
                    video_url: ad.video_url,
                    duration: effectiveDuration,
                    reward_mb: rewardMB,
                    reward_bytes: rewardBytes,
                    is_video: !!ad.video_url,
                    start_token: startToken
                }
            });
            
        } catch (error) {
            console.error('❌ Get ad error:', error);
            res.json({ 
                success: false, 
                message: 'Imeshindikana kupata tangazo.' 
            });
        }
    },

    // List all available ads (video list) - SASHA URIASISHAJI
    async getAdsList(req, res) {
        try {
            const user = req.session.hotbando_user;
            if (!user) {
                return res.json({ 
                    success: false, 
                    message: 'Umelazimika kuingia kwenye akaunti yako.' 
                });
            }

            const [todayViews] = await db.execute(
                'SELECT COUNT(*) as count FROM ad_views WHERE user_id = ? AND DATE(created_at) = CURDATE()',
                [user.id]
            );

            const [adLimitSetting] = await db.execute(
                'SELECT setting_value FROM system_settings WHERE setting_key = "daily_ad_limit"'
            );
            const dailyAdLimit = adLimitSetting.length > 0 ? parseInt(adLimitSetting[0].setting_value) : 8;

            const [rewardSetting] = await db.execute(
                'SELECT setting_value FROM system_settings WHERE setting_key = "ad_watch_reward_mb"'
            );
            const fallbackRewardMB = rewardSetting.length > 0 ? parseFloat(rewardSetting[0].setting_value) : 15;
            const fallbackRewardBytes = Math.max(0, Math.round((Number.isFinite(fallbackRewardMB) ? fallbackRewardMB : 15) * 1024 * 1024));

            // LEFT JOIN: platform-owned ads (sponsor_id NULL) must be visible too.
            const [ads] = await db.execute(
                `SELECT a.*, u.name AS sponsor_name, u.company_name FROM ads a LEFT JOIN users u ON a.sponsor_id = u.id WHERE a.approved = 1 AND a.is_active = 1 AND a.deleted_at IS NULL AND (a.expires_at IS NULL OR a.expires_at > NOW()) ORDER BY a.likes_count DESC, a.created_at DESC, a.id DESC`
            );

            let windowViews = [];
            let windowCtaEvents = [];
            try {
                const [wv] = await db.execute(
                    `SELECT ad_id, data_earned, created_at FROM ad_views WHERE user_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL ? MINUTE) ORDER BY created_at ASC`,
                    [user.id, AD_COOLDOWN_MINUTES]
                );
                windowViews = Array.isArray(wv) ? wv : [];
            } catch (_) {}
            try {
                const [wc] = await db.execute(
                    `SELECT ad_id, cta_tier, reward_bytes_granted, reward_minutes_granted, created_at FROM ad_cta_events WHERE user_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL ? MINUTE) ORDER BY created_at ASC`,
                    [user.id, AD_COOLDOWN_MINUTES]
                );
                windowCtaEvents = Array.isArray(wc) ? wc : [];
            } catch (_) {}

            const formattedAds = ads.map(ad => {
                const rewardBytes = Number(ad.reward_bytes) > 0 ? Number(ad.reward_bytes) : fallbackRewardBytes;
                const { effectiveDuration } = resolveEffectiveAdDuration(ad);
                return {
                    id: ad.id,
                    title: ad.title,
                    description: ad.description,
                    image_url: ad.image_url,
                    video_url: ad.video_url,
                    duration: effectiveDuration,
                    reward_mb: Math.round(rewardBytes / (1024 * 1024)),
                    reward_bytes: rewardBytes,
                    golden_reward_bytes: Number(ad.golden_reward_bytes || 0),
                    cta_tier: ad.cta_tier || 'standard_green',
                    is_video: !!ad.video_url,
                    sponsor_name: ad.sponsor_name,
                    company_name: ad.company_name,
                    views_count: ad.views_count
                };
            });

            const { waveAds, recommendationWindow } = buildAdRecommendationWindow({
                ads: formattedAds,
                windowViews,
                windowCtaEvents,
                includeWatchedInWave: true
            });

            res.json({
                success: true,
                ads: waveAds,
                recommendationWindow,
                preparingMessage: recommendationWindow.preparingMessage || (recommendationWindow.cooldownActive ? PREPARING_NEW_ADS_MESSAGE : null),
                adsWatchedToday: todayViews[0].count,
                adsRemaining: Math.max(0, dailyAdLimit - todayViews[0].count),
                resetIn: secondsUntilMidnight()
            });
        } catch (error) {
            console.error('❌ Get ads list error:', error);
            res.json({ 
                success: false, 
                message: 'Imeshindikana kupata matangazo.' 
            });
        }
    },
    
    // Complete ad watch - SASHA URIASISHI
    async completeAd(req, res) {
        try {
            const { ad_id, watched_duration } = req.body;
            const user = req.session.hotbando_user;
            
            if (!user) {
                return res.json({ 
                    success: false, 
                    message: 'Umelazimika kuingia kwenye akaunti yako.' 
                });
            }
            
            const completionToken = req.body?.completion_token ? String(req.body.completion_token) : null;
            const priorCompleted = req.session.lastCompletedAd;
            if (!req.session.ad_start && completionToken && priorCompleted &&
                priorCompleted.token === completionToken &&
                Number(priorCompleted.ad_id) === Number(ad_id)) {
                return res.json({
                    success: true,
                    alreadyCompleted: true,
                    duplicate: true,
                    addedMB: 0,
                    totalMB: priorCompleted.totalMB,
                    routerConnected: priorCompleted.routerConnected,
                    pendingRouter: priorCompleted.pendingRouter,
                    adsWatchedToday: priorCompleted.adsWatchedToday,
                    adsRemaining: priorCompleted.adsRemaining,
                    message: priorCompleted.message
                });
            }

            const [views] = await db.execute(
                'SELECT COUNT(*) as count FROM ad_views WHERE user_id = ? AND DATE(created_at) = CURDATE()',
                [user.id]
            );
            
            const [adLimitSetting] = await db.execute(
                'SELECT setting_value FROM system_settings WHERE setting_key = "daily_ad_limit"'
            );
            const dailyAdLimit = adLimitSetting.length > 0 ? parseInt(adLimitSetting[0].setting_value) : 8;
            
            if (views[0].count >= dailyAdLimit) {
                return res.json({ 
                    success: false, 
                    message: 'Umeshazidi kiasi cha matangazo leo. Jaribu kesho tena.' 
                });
            }
            
            const [ads] = await db.execute(
                `SELECT * FROM ads WHERE id = ? AND ${LIVE_AD_SQL}`,
                [ad_id]
            );
            
            if (ads.length === 0) {
                return res.json({ 
                    success: false, 
                    message: 'Tangazo halipo au halijaidhinishwa.' 
                });
            }
            
            const ad = ads[0];
            const rewardBytes = await resolveAdRewardBytes(ad);
            const { effectiveDuration } = resolveEffectiveAdDuration(ad);

            const [earnedToday] = await db.execute(
                'SELECT COALESCE(SUM(data_earned), 0) AS total FROM ad_views WHERE user_id = ? AND DATE(created_at) = CURDATE()',
                [user.id]
            );
            if (Number(earnedToday[0].total) + rewardBytes > MAX_DAILY_AD_REWARD_BYTES) {
                return res.json({
                    success: false,
                    message: 'Umefikia kikomo cha 500MB za matangazo kwa leo. Jaribu kesho tena.'
                });
            }

            // Validate watched_duration against the effective duration (never higher
            // than the actual local video file duration so a full watch passes).
            const [minPctSetting] = await db.execute(
                'SELECT setting_value FROM system_settings WHERE setting_key = "min_ad_watch_percentage"'
            );
            const minWatchPct = minPctSetting.length > 0 ? parseInt(minPctSetting[0].setting_value) : 80;
            const minRequiredDuration = Math.max(1, Math.ceil((effectiveDuration * minWatchPct) / 100));
            const actualDuration = Math.round(Number(watched_duration) || 0);

            if (actualDuration < minRequiredDuration) {
                return res.json({
                    success: false,
                    message: `Tazama tangazo kwa angalau ${minRequiredDuration} sekundi ili upate reward.`
                });
            }

            // Server-side time check: ad must have been served by getAd, and enough
            // wall-clock time must have elapsed since. This prevents spoofing
            // watched_duration without actually waiting.
            const adStart = req.session.ad_start;
            if (!adStart || adStart.ad_id !== ad.id) {
                return res.json({
                    success: false,
                    message: 'Tangazo halijaanza. Jaza kutoka kwenye ukurasa wa matangazo.'
                });
            }
            const elapsedSeconds = Math.floor((Date.now() - adStart.started_at) / 1000);
            if (elapsedSeconds < minRequiredDuration) {
                return res.json({
                    success: false,
                    message: `Subiri angalau ${minRequiredDuration} sekundi (kimepita ${elapsedSeconds}) kisha maliza tangazo.`
                });
            }
            const activeStartToken = adStart.token || null;
            // Clear the start before opening the serialized DB transaction so
            // sequential replays fail immediately and concurrent requests are
            // serialized by the FOR UPDATE lock on the customer row.
            delete req.session.ad_start;

            const portalTarget = getCurrentPortalTarget(req);
            let viewsCountBefore = 0;
            let newFreeBytes = Number(user.free_bytes || 0);
            let lockedUsageUntil = user.usage_until || null;
            let earlyReject = null;

            const conn = await db.getConnection();
            try {
                await conn.beginTransaction();

                const [lockedUsers] = await conn.execute(
                    'SELECT id, free_bytes, usage_until FROM users WHERE id = ? FOR UPDATE',
                    [user.id]
                );
                if (lockedUsers.length === 0) {
                    await conn.rollback();
                    return res.json({ success: false, message: 'Akaunti haipatikani.' });
                }

                const [txViews] = await conn.execute(
                    'SELECT COUNT(*) as count FROM ad_views WHERE user_id = ? AND DATE(created_at) = CURDATE()',
                    [user.id]
                );
                viewsCountBefore = Number(txViews[0]?.count || 0);
                if (viewsCountBefore >= dailyAdLimit) {
                    earlyReject = { success: false, message: 'Umeshazidi kiasi cha matangazo leo. Jaribu kesho tena.' };
                }

                if (!earlyReject) {
                    const [txEarnedToday] = await conn.execute(
                        'SELECT COALESCE(SUM(data_earned), 0) AS total FROM ad_views WHERE user_id = ? AND DATE(created_at) = CURDATE()',
                        [user.id]
                    );
                    if (Number(txEarnedToday[0]?.total || 0) + rewardBytes > MAX_DAILY_AD_REWARD_BYTES) {
                        earlyReject = { success: false, message: 'Umefikia kikomo cha 500MB za matangazo kwa leo. Jaribu kesho tena.' };
                    }
                }

                if (!earlyReject) {
                    const [recentViews] = await conn.execute(
                        'SELECT id FROM ad_views WHERE user_id = ? AND ad_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL ? MINUTE) LIMIT 1',
                        [user.id, ad_id, AD_COOLDOWN_MINUTES]
                    );
                    if (recentViews.length > 0) {
                        earlyReject = {
                            success: false,
                            watchedAlready: true,
                            addedMB: 0,
                            message: `Tangazo hili umeshalitazama tayari (watched already). ${PREPARING_NEW_ADS_MESSAGE}`
                        };
                    }
                }

                if (earlyReject) {
                    await conn.rollback();
                    return res.json(earlyReject);
                }

                await conn.execute(
                    'INSERT INTO ad_views (user_id, ad_id, watched_duration, data_earned, ip_address, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, NOW())',
                    [user.id, ad_id, actualDuration, rewardBytes, req.ip, req.headers['user-agent']]
                );

                newFreeBytes = Number(lockedUsers[0].free_bytes || 0) + Number(rewardBytes);
                lockedUsageUntil = lockedUsers[0].usage_until;
                await conn.execute(
                    'UPDATE users SET free_bytes = free_bytes + ?, total_data_earned = COALESCE(total_data_earned, 0) + ? WHERE id = ?',
                    [rewardBytes, rewardBytes, user.id]
                );

                if (portalTarget && portalTarget.mac && portalTarget.routerID) {
                    await bindCustomerPortalDevice(conn, user.id, portalTarget.mac, portalTarget.routerID, { markFreeUsed: true });
                }

                await conn.execute(
                    'UPDATE ads SET views_count = views_count + 1 WHERE id = ?',
                    [ad.id]
                );

                await conn.commit();
            } catch (txError) {
                await conn.rollback();
                throw txError;
            } finally {
                conn.release();
            }

            // Update session data from committed DB balance
            req.session.hotbando_user.free_bytes = newFreeBytes;
            if (portalTarget && portalTarget.mac && portalTarget.routerID) {
                req.session.hotbando_user.mac_address = portalTarget.mac;
                req.session.hotbando_user.last_router_id = portalTarget.routerID;
            }

            // Campaign-backed ad: log the lead and charge the advertiser once per user.
            if (ad.campaign_id) {
                try {
                    await Campaign.recordAdCampaignCompletion(ad.campaign_id, user.id, {
                        watch_duration_seconds: actualDuration,
                        completion_percentage: Math.min(100, Math.round((actualDuration / Math.max(1, effectiveDuration)) * 100)),
                        reward_bytes: rewardBytes,
                        ip_address: req.ip,
                        user_agent: req.headers['user-agent']
                    });
                } catch (campaignErr) {
                    console.warn('⚠️ Could not record campaign completion:', campaignErr.message);
                }
            }

            // Push the new allowance to the router with a bounded inline wait
            // so the customer's reward button responds promptly even if the
            // router tunnel is momentarily slow or offline; sync continues in background.
            let routerConnected = false;
            try {
                const target = portalTarget;
                const routerID = target ? await resolveRegisteredRouter(target.routerID) : null;
                if (target && routerID) {
                    const usageUntil = lockedUsageUntil ? new Date(lockedUsageUntil) : null;
                    const isPaid = usageUntil && usageUntil > new Date();
                    const uptime = isPaid ? Math.max(0, (usageUntil - new Date()) / 1000) : 0;
                    const syncPromise = mikrotikService.addUserToRouter(
                        target.mac, routerID, uptime, isPaid ? 0 : newFreeBytes
                    ).catch((routerErr) => {
                        console.warn('⚠️ Could not extend router data after ad:', routerErr.message);
                        return false;
                    });
                    const inlineTimeoutMs = Math.max(250, parseInt(process.env.ROUTER_INLINE_SYNC_TIMEOUT_MS || '2500', 10));
                    let timer;
                    const timeoutPromise = new Promise((resolve) => {
                        timer = setTimeout(() => resolve(false), inlineTimeoutMs);
                        if (timer.unref) timer.unref();
                    });
                    routerConnected = Boolean(await Promise.race([syncPromise, timeoutPromise]).finally(() => clearTimeout(timer)));
                }
            } catch (routerErr) {
                console.warn('⚠️ Could not extend router data after ad:', routerErr.message);
            }
            
            const rewardMB = Math.round(rewardBytes / (1024 * 1024));
            const newTotalMB = Math.round(newFreeBytes / (1024 * 1024));
            const pendingRouter = !routerConnected;
            const resultMessage = pendingRouter
                ? `Umepata ${rewardMB}MB ya data bure kutoka kwa ${ad.title}. MB imeongezwa kwenye akaunti yako; itatumika mara router itakapounganishwa.`
                : `Umepata ${rewardMB}MB ya data bure kutoka kwa ${ad.title}!`;

            if (activeStartToken) {
                req.session.lastCompletedAd = {
                    token: activeStartToken,
                    ad_id: ad.id,
                    totalMB: newTotalMB,
                    routerConnected,
                    pendingRouter,
                    adsWatchedToday: viewsCountBefore + 1,
                    adsRemaining: Math.max(0, dailyAdLimit - (viewsCountBefore + 1)),
                    message: resultMessage
                };
            }

            const freeMBFormatted = (Math.max(0, Number(newFreeBytes || 0)) / (1024 * 1024)).toFixed(2);
            const lockedUntilMs = lockedUsageUntil ? new Date(lockedUsageUntil).getTime() : 0;
            const remainingSeconds = lockedUntilMs > Date.now() ? Math.round((lockedUntilMs - Date.now()) / 1000) : 0;

            res.json({ 
                success: true, 
                addedMB: rewardMB,
                totalMB: newTotalMB,
                freeMB: freeMBFormatted,
                freeBytes: Math.max(0, Number(newFreeBytes || 0)),
                remainingSeconds,
                freeActive: Math.max(0, Number(newFreeBytes || 0)) > 0,
                hasActiveBalance: remainingSeconds > 0 || Math.max(0, Number(newFreeBytes || 0)) > 0,
                routerConnected,
                pendingRouter,
                adsWatchedToday: viewsCountBefore + 1,
                adsRemaining: Math.max(0, dailyAdLimit - (viewsCountBefore + 1)),
                message: resultMessage
            });
            
        } catch (error) {
            console.error('Complete ad error:', error);
            res.json({ 
                success: false, 
                message: 'Imeshindikana kukamilisha tangazo.' 
            });
        }
    },
    
    // Logout - REAL ROUTER DISCONNECTION
    async logout(req, res) {
        const user = req.session.hotbando_user;
        const target = getCurrentPortalTarget(req);
        if (user && target) {
            console.log(`👋 REAL User ${user.name} logged out:`, {
                mac: target.mac,
                router: target.routerID
            });
            
            try {
                const removed = await mikrotikService.removeUserFromRouter(target.mac, target.routerID, target.clientIP);
                if (removed === true) {
                    console.log(`🔗 User disconnected from router`);
                } else {
                    console.warn('⚠️ Router session absence was not verified during logout');
                }
            } catch (routerError) {
                console.warn('⚠️ Could not remove user from router during logout:', routerError.message);
            }
        }
        
        req.session.destroy((err) => {
            if (err) {
                console.error('❌ Logout error:', err);
            }
            res.redirect('/hotspot');
        });
    },
    
    // Get user info API
    async getUserInfo(req, res) {
        try {
            const { phone_number } = req.params;

            // Only allow a customer to view their own info, or an admin to view any
            const customer = req.session.hotbando_user;
            const admin = req.session.admin_user;
            const isOwnAccount = customer && customer.phone_number === phone_number;
            const isAdmin = admin && (admin.role === 'admin' || admin.role === 'super_admin');

            if (!isOwnAccount && !isAdmin) {
                return res.status(401).json({
                    success: false,
                    message: 'Unauthorized: unajihitaji kuingia kwenye akaunti yako.'
                });
            }

            const [users] = await db.execute(
                'SELECT id, name, phone_number, package, location, moneyspent, usage_start, usage_until, free_bytes FROM users WHERE phone_number = ? AND role = "customer"',
                [phone_number]
            );
            
            if (users.length === 0) {
                return res.status(404).json({ 
                    success: false, 
                    message: 'Mtumiaji huyo hajapatikana.' 
                });
            }
            
            const user = users[0];
            const freeMB = Math.round(user.free_bytes / (1024 * 1024));
            const { password: _pw3, ...safeUserData } = user;
            
            res.json({ 
                success: true, 
                data: {
                    ...safeUserData,
                    free_mb: freeMB
                }
            });
            
        } catch (error) {
            console.error('❌ Get user info error:', error);
            res.status(500).json({ 
                success: false, 
                message: 'Imeshindikana kupata taarifa za mtumiaji.' 
            });
        }
    },
    

     
  // ==================== USER MANAGEMENT ONLY ====================
  
  /**
   * Get all customers with pagination and search
   */
  async getCustomers(req, res) {
    try {
      const { search, page = 1, limit = 50 } = req.query;
      const offset = (page - 1) * limit;
      
      console.log(`📋 Loading customers - Page: ${page}, Search: "${search}"`);
      
      let query = `
        SELECT
          id, name, phone_number, package, location,
          moneyspent, usage_start, usage_until,
          free_bytes,
          mac_address, last_router_id, is_active,
          created_at, updated_at
        FROM users
        WHERE role = 'customer'
      `;
      let params = [];
      
      if (search && search.trim() !== '') {
        query += ' AND (phone_number LIKE ? OR name LIKE ? OR mac_address LIKE ? OR location LIKE ?)';
        params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
      }
      
      query += ` ORDER BY id DESC LIMIT ${parseInt(limit)} OFFSET ${parseInt(offset)}`;
      
      const [customers] = await db.execute(query, params);

      // Get total count for pagination
      let countQuery = 'SELECT COUNT(*) as total FROM users WHERE role = "customer"';
      let countParams = [];
      if (search && search.trim() !== '') {
        countQuery += ' AND (phone_number LIKE ? OR name LIKE ? OR mac_address LIKE ? OR location LIKE ?)';
        countParams.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
      }
      
      const [totalResult] = await db.execute(countQuery, countParams);

      console.log(`✅ Customers loaded: ${customers.length}, Total: ${totalResult[0].total}`);

      return res.json({
        success: true,
        data: customers,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total: totalResult[0].total,
          pages: Math.ceil(totalResult[0].total / limit)
        }
      });
    } catch (error) {
      console.error('❌ Error fetching customers:', error);
      return res.status(500).json({ 
        success: false, 
        message: 'Failed to load customers', 
        error: error.message 
      });
    }
  },

  /**
   * Get online customers (currently connected users)
   */
  async getOnlineCustomers(req, res) {
    try {
      console.log('🌐 Fetching online customers...');
      
      const [onlineCustomers] = await db.execute(`
        SELECT
          u.id, u.name, u.phone_number, u.mac_address,
          u.location, u.last_router_id, u.usage_until,
          TIMESTAMPDIFF(MINUTE, u.updated_at, NOW()) as minutes_ago,
          m.router_name, m.status as router_status
        FROM users u
        LEFT JOIN mikrotiks m ON u.last_router_id = m.router_id
        WHERE u.usage_until > NOW()
        AND u.updated_at > DATE_SUB(NOW(), INTERVAL 10 MINUTE)
        AND u.role = 'customer'
        ORDER BY u.updated_at DESC
      `);
      
      console.log(`✅ Online customers found: ${onlineCustomers.length}`);
      
      return res.json({
        success: true,
        data: onlineCustomers,
        count: onlineCustomers.length
      });
    } catch (error) {
      console.error('❌ Error fetching online customers:', error);
      return res.status(500).json({ 
        success: false, 
        message: 'Failed to load online customers', 
        error: error.message 
      });
    }
  },

  /**
   * Get all routers
   */
  async getRouters(req, res) {
    try {
      console.log('📡 Fetching routers...');
      
      const [routers] = await db.execute('SELECT * FROM mikrotiks ORDER BY id DESC');
      
      console.log(`✅ Routers found: ${routers.length}`);
      
      return res.json({ 
        success: true, 
        data: routers, 
        count: routers.length 
      });
    } catch (error) {
      console.error('❌ Error fetching routers:', error);
      return res.status(500).json({ 
        success: false, 
        message: 'Failed to load routers', 
        error: error.message 
      });
    }
  },

  /**
   * Get router sessions (currently empty - for future integration)
   */
  async getRouterSessions(req, res) {
    try {
      const { routerID } = req.params;
      console.log(`🔄 Fetching sessions for router: ${routerID}`);
      
      // Return empty array for now - can integrate with Mikrotik API later
      const sessions = [];
      
      return res.json({ 
        success: true, 
        data: sessions, 
        count: sessions.length 
      });
    } catch (error) {
      console.error('❌ Error fetching router sessions:', error);
      return res.status(500).json({ 
        success: false, 
        message: 'Failed to load router sessions', 
        error: error.message 
      });
    }
  },

  /**
   * Suspend a customer
   */
  async suspendCustomer(req, res) {
    try {
      const { id } = req.params;
      const { reason, suspended_until, is_permanent } = req.body;

      console.log(`⏸️ Suspending user ${id}`);

      // Check if user exists
      const [users] = await db.execute('SELECT id, name, mac_address, last_router_id FROM users WHERE id = ? AND role = "customer"', [id]);
      if (users.length === 0) {
        return res.status(404).json({ success: false, message: 'User not found' });
      }

      const user = users[0];

      // Add to suspension table
      await db.execute(
        'INSERT INTO user_suspensions (user_id, reason, suspended_by, suspended_until, is_permanent) VALUES (?, ?, ?, ?, ?)',
        [id, reason, req.session.admin_user.id, suspended_until, is_permanent || 0]
      );
      
      // Update user status
      await db.execute(
        'UPDATE users SET usage_until = NOW(), is_active = 0 WHERE id = ?',
        [id]
      );

      if (user.mac_address && user.last_router_id && typeof mikrotikService.expireUserOnRouter === 'function') {
        try {
          await mikrotikService.expireUserOnRouter(user.mac_address, user.last_router_id);
        } catch (routerErr) {
          console.warn(`⚠️ Could not kick suspended user ${user.id} from ${user.last_router_id}: ${routerErr.message}`);
        }
      }

      console.log(`✅ User ${user.name} suspended successfully`);

      return res.json({ 
        success: true, 
        message: `User ${user.name} has been suspended successfully` 
      });
    } catch (error) {
      console.error('❌ Error suspending user:', error);
      return res.status(500).json({ 
        success: false, 
        message: 'Failed to suspend user', 
        error: error.message 
      });
    }
  },

  /**
   * Delete a customer permanently
   */
  async deleteCustomer(req, res) {
    try {
      const { id } = req.params;

      console.log(`🗑️ Deleting user ${id}`);

      // Check if user exists
      const [users] = await db.execute('SELECT id, name, mac_address, last_router_id FROM users WHERE id = ? AND role = "customer"', [id]);
      if (users.length === 0) {
        return res.status(404).json({ success: false, message: 'User not found' });
      }

      const user = users[0];

      if (user.mac_address && user.last_router_id && typeof mikrotikService.expireUserOnRouter === 'function') {
        try {
          await mikrotikService.expireUserOnRouter(user.mac_address, user.last_router_id);
        } catch (routerErr) {
          console.warn(`⚠️ Could not kick deleted user ${user.id} from ${user.last_router_id}: ${routerErr.message}`);
        }
      }

      // Delete user
      const [result] = await db.execute('DELETE FROM users WHERE id = ? AND role = "customer"', [id]);
      
      if (result.affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'User not found' });
      }

      console.log(`✅ User ${user.name} deleted successfully`);

      return res.json({ 
        success: true, 
        message: `User ${user.name} has been deleted permanently`,
        deletedId: id 
      });
    } catch (error) {
      console.error('❌ Error deleting user:', error);
      return res.status(500).json({ 
        success: false, 
        message: 'Failed to delete user', 
        error: error.message 
      });
    }
  },

  /**
   * Reboot a router
   */
  async rebootRouter(req, res) {
    try {
      const { routerID } = req.params;

      console.log(`🔄 Rebooting router: ${routerID}`);

      // For now, just simulate success since we don't have real Mikrotik integration
      const success = true;
      
      if (success) {
        console.log(`✅ Router ${routerID} rebooted successfully`);
        return res.json({
          success: true,
          message: `Router has been rebooted successfully`
        });
      } else {
        return res.json({
          success: false,
          message: 'Failed to reboot router'
        });
      }
    } catch (error) {
      console.error('❌ Error rebooting router:', error);
      return res.status(500).json({ 
        success: false, 
        message: 'Failed to reboot router', 
        error: error.message 
      });
    }
  },

  /**
   * Unsuspend a customer (additional function for completeness)
   */
  async unsuspendCustomer(req, res) {
    try {
      const { id } = req.params;

      console.log(`▶️ Unsuspending user ${id}`);

      // Check if user exists
      const [users] = await db.execute('SELECT id, name FROM users WHERE id = ?', [id]);
      if (users.length === 0) {
        return res.status(404).json({ success: false, message: 'User not found' });
      }

      const user = users[0];

      // Update user status
      await db.execute(
        'UPDATE users SET is_active = 1 WHERE id = ?',
        [id]
      );

      console.log(`✅ User ${user.name} unsuspended successfully`);

      return res.json({ 
        success: true, 
        message: `User ${user.name} has been unsuspended successfully` 
      });
    } catch (error) {
      console.error('❌ Error unsuspending user:', error);
      return res.status(500).json({ 
        success: false, 
        message: 'Failed to unsuspend user', 
        error: error.message 
      });
    }
  },

  /**
   * Adjust customer subscription
   */
  async adjustCustomerSubscription(req, res) {
    try {
      const { id } = req.params;
      const { usage_until, package_name, free_bytes } = req.body;

      console.log(`⚙️ Adjusting subscription for user ${id}`);

      // Check if user exists
      const [users] = await db.execute('SELECT id, name FROM users WHERE id = ? AND role = "customer"', [id]);
      if (users.length === 0) {
        return res.status(404).json({ success: false, message: 'User not found' });
      }

      const user = users[0];
      const updateFields = [];
      const params = [];

      if (usage_until) {
        updateFields.push('usage_until = ?');
        params.push(usage_until);
      }
      if (package_name) {
        updateFields.push('package = ?');
        params.push(package_name);
      }
      if (free_bytes !== undefined) {
        updateFields.push('free_bytes = ?');
        params.push(free_bytes);
      }
      
      updateFields.push('updated_at = NOW()');
      params.push(id);

      await db.execute(
        `UPDATE users SET ${updateFields.join(', ')} WHERE id = ?`,
        params
      );

      console.log(`✅ Subscription adjusted for user ${user.name}`);

      return res.json({ 
        success: true, 
        message: `Subscription for ${user.name} has been updated successfully` 
      });
    } catch (error) {
      console.error('❌ Error adjusting subscription:', error);
      return res.status(500).json({ 
        success: false, 
        message: 'Failed to adjust subscription', 
        error: error.message 
      });
    }
  },

    // Shared atomic voucher redemption + router activation
    async _redeemVoucherForCustomer(req, user, vouch, voucherCode) {
        const now = new Date();
        const [redeemResult] = await db.execute(
            'UPDATE vouchers SET is_used = 1, used_at = ?, used_by = ? WHERE id = ? AND is_used = 0',
            [now, user.id, vouch.id]
        );
        if (redeemResult.affectedRows === 0) {
            return { status: 400, payload: { success: 'error', message: 'Voucher imekwisha kutumika na mtu mwingine.' } };
        }

        const { usageUntil: newUsageUntil } = await extendUserPackage(db, user.id, { ...vouch, name: vouch.package_name })
            .catch(async (activationError) => {
                await db.execute('UPDATE vouchers SET is_used = 0, used_at = NULL, used_by = NULL WHERE id = ?', [vouch.id]);
                throw activationError;
            });

        await db.execute(
            'UPDATE users SET moneyspent = moneyspent + ?, updated_at = NOW() WHERE id = ?',
            [vouch.price, user.id]
        );

        await db.execute(
            'INSERT INTO payments (user_id, package_id, amount, payment_method, status, activated, created_at) VALUES (?, ?, ?, "voucher", "completed", 1, NOW())',
            [user.id, vouch.package_id, vouch.price]
        );

        if (vouch.reseller_profit) {
            try {
                const [sellerRows] = await db.execute('SELECT created_by FROM voucher_batches WHERE id = ?', [vouch.batch_id]);
                const sellerId = sellerRows[0]?.created_by;
                if (sellerId) {
                    const sale = parseFloat(vouch.price);
                    await db.execute(
                        'UPDATE resellers SET balance = balance + ?, total_earned = total_earned + ?, total_vouchers_sold = total_vouchers_sold + 1 WHERE user_id = ?',
                        [sale, sale, sellerId]
                    );
                    await db.execute(
                        `INSERT INTO transactions (user_id, transaction_type, amount, description, status, created_at)
                         VALUES (?, 'commission', ?, ?, 'completed', NOW())`,
                        [sellerId, sale, `Voucher ${vouch.voucher_code} redeemed at TZS ${sale.toLocaleString()}`]
                    );
                }
            } catch (e) {
                console.error('Reseller sale credit error:', e.message);
            }
        } else {
            try {
                const [batchRows] = await db.execute(
                    'SELECT vb.created_by FROM voucher_batches vb WHERE vb.id = ?',
                    [vouch.batch_id]
                );
                if (batchRows.length && batchRows[0].created_by) {
                    const creatorId = batchRows[0].created_by;
                    const [creatorRows] = await db.execute('SELECT role FROM users WHERE id = ?', [creatorId]);
                    if (creatorRows.length && creatorRows[0].role === 'reseller') {
                        const commission = parseFloat(vouch.price) * 0.2;
                        await db.execute(
                            'UPDATE resellers SET total_vouchers_sold = total_vouchers_sold + 1, total_earned = total_earned + ? WHERE user_id = ?',
                            [parseFloat(vouch.price) * 0.8, creatorId]
                        );
                        await db.execute(
                            `INSERT INTO transactions (user_id, transaction_type, amount, description, status, created_at)
                             VALUES (?, 'commission', ?, ?, 'completed', NOW())`,
                            [creatorId, commission, `Platform commission 20% on voucher ${vouch.voucher_code}`]
                        );
                    }
                }
            } catch (e) {
                console.error('Reseller commission tracking error:', e.message);
            }
        }

        const [updatedUser] = await db.execute('SELECT * FROM users WHERE id = ?', [user.id]);
        const safeUpdated = updatedUser[0] ? (({ password: _pw2, ...rest }) => rest)(updatedUser[0]) : null;

        const target = getCurrentPortalTarget(req);
        const mac = target ? target.mac : null;
        const routerID = target ? await resolveRegisteredRouter(target.routerID) : null;

        let routerConnected = false;
        if (mac && routerID) {
            try {
                await bindCustomerPortalDevice(db, user.id, mac, routerID);
                req.session.mac = mac;
                req.session.routerID = routerID;
                if (safeUpdated) {
                    safeUpdated.mac_address = mac;
                    safeUpdated.last_router_id = routerID;
                }
                const uptime = Math.max(0, (newUsageUntil.getTime() - now.getTime()) / 1000);
                routerConnected = await mikrotikService.addUserToRouter(mac, routerID, uptime, 0);
                console.log(`🔗 Auto-connected ${user.name || user.phone_number} after voucher redemption`);
            } catch (routerErr) {
                console.warn('⚠️ Auto-connect after voucher failed (non-critical):', routerErr.message);
            }
        }

        console.log(`✅ User ${user.name || user.phone_number} redeemed voucher ${voucherCode} for package ${vouch.package_name}, duration: ${vouch.duration_hours}h`);

        return {
            status: 200,
            safeUpdated,
            payload: {
                success: 'success',
                message: routerConnected
                    ? 'Voucher imefanikiwa! Umeunganishwa na WiFi + internet.'
                    : 'Voucher imehifadhiwa, lakini router haijathibitisha muunganisho bado. Tafadhali jaribu kuunganisha tena.',
                package: vouch.package_name,
                until: newUsageUntil,
                routerConnected,
                duration: formatRemainingTime(vouch.duration_hours * 3600)
            }
        };
    },

    // Quick captive portal voucher redemption (phone + voucher, no password login required)
    async quickVoucher(req, res) {
        try {
            const rawPhone = req.body.phone_number || req.body.phoneNumber || req.body.phone;
            const voucherCode = String(req.body.voucher_code || req.body.voucher || '').trim().toUpperCase();
            if (!rawPhone) {
                return res.status(400).json({ success: 'error', message: 'Tafadhali weka namba yako ya simu.' });
            }
            if (!voucherCode) {
                return res.status(400).json({ success: 'error', message: 'Tafadhali ingiza namba ya vocha.' });
            }

            const [vouchers] = await db.execute(
                'SELECT v.*, p.duration_hours, p.name AS package_name, p.data_limit_mb FROM vouchers v JOIN packages p ON v.package_id = p.id WHERE v.voucher_code = ? AND v.is_used = 0 AND (v.expires_at IS NULL OR v.expires_at > NOW())',
                [voucherCode]
            );
            if (vouchers.length === 0) {
                return res.status(400).json({ success: 'error', message: 'Voucher sio sahihi, imetumika, au imekwisha muda wake.' });
            }

            const target = getCurrentPortalTarget(req);
            const routerID = target ? await resolveRegisteredRouter(target.routerID) : null;
            const resolved = await findOrCreateQuickPortalCustomer(db, {
                rawPhone,
                routerID,
                mac: target?.mac || null,
                location: req.session?.location || null,
                clientIP: req.ip || null
            });
            if (resolved.error) {
                return res.status(resolved.status || 400).json({ success: 'error', message: resolved.error });
            }

            const outcome = await hotspotController._redeemVoucherForCustomer(req, resolved.user, vouchers[0], voucherCode);
            if (req.session.hotbando_user?.id === resolved.user.id && outcome.safeUpdated) {
                req.session.hotbando_user = outcome.safeUpdated;
            }
            return res.status(outcome.status).json({
                ...outcome.payload,
                phone: resolved.normalizedPhone
            });
        } catch (error) {
            console.error('❌ Quick voucher error:', error);
            return res.status(500).json({ success: 'error', message: 'Imeshindikana kutumia voucher.' });
        }
    },

    // Voucher redemption
    async voucher(req, res) {
        try {
            const { voucher_code, voucher } = req.body;
            const voucherCode = String(voucher_code || voucher || '').trim().toUpperCase();
            const user = req.session.hotbando_user;

            if (!user) {
                return res.status(401).json({ success: 'error', message: 'Umelazimika kuingia kwenye akaunti yako.' });
            }

            if (!voucherCode) {
                return res.status(400).json({ success: 'error', message: 'Tafadhali ingiza namba ya vocha.' });
            }

            const [vouchers] = await db.execute(
                'SELECT v.*, p.duration_hours, p.name AS package_name, p.data_limit_mb FROM vouchers v JOIN packages p ON v.package_id = p.id WHERE v.voucher_code = ? AND v.is_used = 0 AND (v.expires_at IS NULL OR v.expires_at > NOW())',
                [voucherCode]
            );

            if (vouchers.length === 0) {
                return res.status(400).json({ success: 'error', message: 'Voucher sio sahihi, imetumika, au imekwisha muda wake.' });
            }

            const outcome = await hotspotController._redeemVoucherForCustomer(req, user, vouchers[0], voucherCode);
            if (outcome.safeUpdated) {
                req.session.hotbando_user = outcome.safeUpdated;
            }
            return res.status(outcome.status).json(outcome.payload);
        } catch (error) {
            console.error('❌ Voucher error:', error);
            res.json({
                success: 'error',
                message: 'Imeshindikana kutumia voucher.'
            });
        }
    },
    
    // Package purchase
    async purchasePackage(req, res) {
        try {
            const { package_id } = req.body;
            const user = req.session.hotbando_user;
            
            if (!user) {
                return res.json({ 
                    success: 'error', 
                    message: 'Umelazimika kuingia kwenye akaunti yako.' 
                });
            }
            
            const now = new Date();
            
            const [packages] = await db.execute('SELECT * FROM packages WHERE id = ? AND is_active = 1', [package_id]);
            
            if (packages.length === 0) {
                return res.json({ 
                    success: 'error', 
                    message: 'Kifurushi hicho hakipo.' 
                });
            }
            
            const pkg = packages[0];

            // C2 FIX: Verify a real, UNCLAIMED payment exists (ClickPesa or voucher).
            // Atomic claim (activated=1) guarantees one payment extends time once.
            const [verifiedPayments] = await db.execute(
                'SELECT id FROM payments WHERE user_id = ? AND package_id = ? AND status = "completed" AND activated = 0 AND payment_method IN ("clickpesa","voucher") AND created_at > DATE_SUB(NOW(), INTERVAL 30 MINUTE) LIMIT 1',
                [user.id, package_id]
            );
            if (verifiedPayments.length === 0) {
                // No unclaimed payment — maybe the webhook already activated it.
                const [done] = await db.execute(
                    'SELECT id FROM payments WHERE user_id = ? AND package_id = ? AND status = "completed" AND activated = 1 AND payment_method IN ("clickpesa","voucher") AND created_at > DATE_SUB(NOW(), INTERVAL 30 MINUTE) LIMIT 1',
                    [user.id, package_id]
                );
                if (done.length > 0) {
                    const [fresh] = await db.execute('SELECT usage_until FROM users WHERE id = ?', [user.id]);
                    return res.json({
                        success: 'success',
                        message: 'Kifurushi tayari kimewashwa.',
                        package: pkg.name,
                        until: fresh[0]?.usage_until || null
                    });
                }
                return res.status(400).json({ 
                    success: 'error', 
                    message: 'Lipa kupitia ClickPesa kwanza kabla ya kuamilisha kifurushi.' 
                });
            }
            const [claim] = await db.execute(
                'UPDATE payments SET activated = 1 WHERE id = ? AND activated = 0',
                [verifiedPayments[0].id]
            );
            if (claim.affectedRows === 0) {
                const [fresh] = await db.execute('SELECT usage_until FROM users WHERE id = ?', [user.id]);
                return res.json({
                    success: 'success',
                    message: 'Kifurushi tayari kimewashwa.',
                    package: pkg.name,
                    until: fresh[0]?.usage_until || null
                });
            }
            
            const { usageUntil: newUsageUntil } = await extendUserPackage(db, user.id, pkg);

            await db.execute(
                'UPDATE users SET moneyspent = moneyspent + ?, updated_at = NOW() WHERE id = ?',
                [pkg.price, user.id]
            );
            
            // Verified payment (clickpesa/voucher) is already recorded — no extra row.
            
            const [updatedUser] = await db.execute('SELECT * FROM users WHERE id = ?', [user.id]);
            const { password: _pw2, ...safeUpdated } = updatedUser[0];
            req.session.hotbando_user = safeUpdated;

            // Activate the package on the router as part of the purchase so it
            // is not left as a DB-only entitlement.
            const target = getCurrentPortalTarget(req);
            const mac = target ? target.mac : null;
            const routerID = target ? await resolveRegisteredRouter(target.routerID) : null;
            let routerConnected = false;
            if (mac && routerID) {
                try {
                    await bindCustomerPortalDevice(db, user.id, mac, routerID);
                    req.session.mac = mac;
                    req.session.routerID = routerID;
                    req.session.hotbando_user.mac_address = mac;
                    req.session.hotbando_user.last_router_id = routerID;
                    const uptime = Math.max(0, (newUsageUntil.getTime() - now.getTime()) / 1000);
                    routerConnected = await mikrotikService.addUserToRouter(mac, routerID, uptime, 0);
                } catch (routerErr) {
                    console.warn('⚠️ Auto-connect after package purchase failed:', routerErr.message);
                }
            }
            
            console.log(`✅ User ${user.name} purchased package ${pkg.name} for TSH ${pkg.price}`);
            
            res.json({ 
                success: 'success', 
                message: routerConnected
                    ? `Kifurushi cha ${pkg.name} kimenunuliwa kikamilifu!`
                    : `Kifurushi cha ${pkg.name} kimehifadhiwa. Bonyeza "Wasiliana na Mtandao" kukamilisha muunganisho.`,
                package: pkg.name,
                until: newUsageUntil,
                amount: pkg.price,
                routerConnected,
                duration: formatRemainingTime(pkg.duration_hours * 3600)
            });
            
        } catch (error) {
            console.error('❌ Package purchase error:', error);
            res.json({ 
                success: 'error', 
                message: 'Imeshindikana kununua kifurushi.' 
            });
        }
    },

    // System health check - REAL STATUS
    async healthCheck(req, res) {
        try {
            const systemHealth = await mikrotikService.getSystemHealth();
            const routerStatus = await mikrotikService.checkRouterStatus(req.session.routerID || 'router-default');
            
            let connectedUsers = 0;
            try {
                const sessions = await mikrotikService.getActiveSessions(req.session.routerID || 'router-default');
                connectedUsers = sessions.length;
            } catch (error) {
                console.warn('⚠️ Could not get connected users count for health check');
            }
            
            res.json({
                success: true,
                system: systemHealth,
                router: {
                    ...routerStatus,
                    connectedUsers: connectedUsers
                },
                device: {
                    mac: req.session.mac,
                    ip: req.session.clientIP || req.ip,
                    location: req.session.location,
                    router: req.session.routerID
                },
                timestamp: new Date(),
                message: 'System iko tayari kutumika'
            });
        } catch (error) {
            console.error('❌ Health check error:', error);
            res.json({
                success: false,
                system: { status: 'degraded' },
                router: { status: 'unknown' },
                timestamp: new Date(),
                message: 'System inakua na changamoto ndogo'
            });
        }
    },

    // Password reset functionality
    async resetPassword(req, res) {
        try {
            const { phone_number, old_password, new_password } = req.body;

            // Require the caller to be the account owner (no unauthenticated resets)
            const customer = req.session.hotbando_user;
            const admin = req.session.admin_user;
            const isAdmin = admin && (admin.role === 'admin' || admin.role === 'super_admin');
            const isOwnAccount = customer && customer.phone_number === phone_number;

            if (!isOwnAccount && !isAdmin) {
                return res.status(401).json({ success: false, message: 'Unauthorized: neno siri hubadilishwa kutoka kwenye akaunti yako mwenyewe.' });
            }

            const [users] = await db.execute(
                'SELECT id, password FROM users WHERE phone_number = ? AND role = "customer"',
                [phone_number]
            );
            
            if (users.length === 0) {
                return res.json({ success: false, message: 'Namba ya simu haijasajiliwa.' });
            }

            // Non-admin users must confirm their current password
            if (!isAdmin) {
                const currentPassword = users[0].password;
                const passwordMatch = await bcrypt.compare(old_password || '', currentPassword);
                if (!passwordMatch) {
                    return res.json({ success: false, message: 'Neno siri la sasa si sahihi.' });
                }
            }
            
            const hashedPassword = await bcrypt.hash(new_password, 12);
            
            await db.execute(
                'UPDATE users SET password = ?, updated_at = NOW() WHERE phone_number = ? AND role = "customer"',
                [hashedPassword, phone_number]
            );
            
            res.json({ success: true, message: 'Neno siri limebadilishwa kikamilifu.' });
            
        } catch (error) {
            console.error('Password reset error:', error);
            res.json({ success: false, message: 'Imeshindikana kubadili neno siri.' });
        }
    },

    // Get real device status
    async getDeviceStatus(req, res) {
        const user = req.session.hotbando_user;
        if (!user) return res.status(401).json({ success: false, message: 'Not logged in' });

        const identityVerified = req.session.portalIdentityVerified === true &&
            req.session.onWifi === true &&
            normalizeClientIP(req.session.portalClientIP) === normalizeClientIP(req.ip);
        const routerID = identityVerified ? req.session.routerID : null;
        const mac = identityVerified ? normalizeMAC(req.session.mac) : null;
        const clientIP = normalizeClientIP(req.session.hotspotClientIP || req.ip);
        if (!routerID || !mac || !clientIP) {
            return res.status(503).json({
                success: false,
                connectionStatus: 'unknown',
                message: 'Current router and device identity could not be verified.'
            });
        }

        try {
            // Query RouterOS directly so API failures remain distinguishable
            // from a valid response containing no active session.
            const conn = await mikrotikService.getRouterConnection(routerID);
            const sessions = await conn.write('/ip/hotspot/active/print');
            if (!Array.isArray(sessions) || sessions.some(session =>
                !session || typeof session !== 'object' || !session['mac-address'] || !session.address
            )) throw new Error('RouterOS returned malformed active session data');
            const candidateIps = getCandidateHotspotIPs(req, clientIP);
            const macSessions = sessions.filter(session => normalizeMAC(session['mac-address']) === mac);
            let isConnectedToRouter = macSessions.some(session => candidateIps.has(normalizeClientIP(session.address)));
            if (!isConnectedToRouter && macSessions.length > 0) {
                try {
                    const hosts = await conn.write('/ip/hotspot/host/print', [`?mac-address=${mac}`]);
                    if (Array.isArray(hosts)) {
                        for (const h of hosts) {
                            const hAddr = normalizeClientIP(h?.address);
                            const hTo = normalizeClientIP(h?.['to-address']);
                            if (candidateIps.has(hAddr) || candidateIps.has(hTo)) {
                                if (hAddr) candidateIps.add(hAddr);
                                if (hTo) candidateIps.add(hTo);
                            }
                        }
                        if (req.session) req.session.hotspotClientAliases = Array.from(candidateIps);
                        isConnectedToRouter = macSessions.some(session => candidateIps.has(normalizeClientIP(session.address)));
                    }
                } catch (_) { /* keep conservative candidateIps match */ }
            }
            if (typeof res.set === 'function') res.set('Cache-Control', 'no-store, private');
            return res.json({
                success: true,
                connectionStatus: isConnectedToRouter ? 'active_session' : 'disconnected',
                isConnectedToRouter,
                connected: isConnectedToRouter
            });
        } catch (error) {
            console.error('❌ Device status error:', error);
            return res.status(503).json({
                success: false,
                connectionStatus: 'unknown',
                message: 'Router connection status is temporarily unavailable.'
            });
        }
    },

    // Disconnect from router
    async disconnect(req, res) {
        try {
            const user = req.session.hotbando_user;
            if (!user) {
                return res.json({ 
                    success: false, 
                    message: 'Umelazimika kuingia kwenye akaunti yako.' 
                });
            }

            const identityVerified = req.session.portalIdentityVerified === true &&
                req.session.onWifi === true &&
                normalizeClientIP(req.session.portalClientIP) === normalizeClientIP(req.ip);
            const mac = identityVerified ? normalizeMAC(req.session.mac) : null;
            const routerID = identityVerified ? req.session.routerID : null;
            const routerClientIP = req.session.hotspotClientIP || req.ip;
            if (!mac || !routerID) {
                return res.status(503).json({ success: false, connectionStatus: 'unknown', message: 'Current device connection cannot be verified.' });
            }

            const candidateIps = getCandidateHotspotIPs(req, routerClientIP);
            let removed = await mikrotikService.removeUserFromRouter(mac, routerID, routerClientIP);
            if (removed === true && candidateIps.size > 1) {
                for (const aliasIp of candidateIps) {
                    if (aliasIp === normalizeClientIP(routerClientIP)) continue;
                    const aliasRemoved = await mikrotikService.removeUserFromRouter(mac, routerID, aliasIp);
                    if (aliasRemoved !== true) removed = false;
                }
            }
            if (removed === true) {
                console.log(`🔗 User ${user.name} verified disconnected from router`);
                return res.json({ success: true, connectionStatus: 'disconnected', message: 'Umeondolewa kwenye mtandao.' });
            }

            // A false result can mean the router was unreachable, timed out,
            // or the session remained. Recheck before choosing active vs unknown.
            try {
                const sessions = await mikrotikService.getActiveSessions(routerID);
                const stillActive = sessions.some(session =>
                    normalizeMAC(session['mac-address']) === mac &&
                    candidateIps.has(normalizeClientIP(session.address))
                );
                if (stillActive) {
                    return res.status(409).json({ success: false, connectionStatus: 'active_session', isConnectedToRouter: true, message: 'Router bado inathibitisha kipindi hiki.' });
                }
                return res.json({ success: true, connectionStatus: 'disconnected', message: 'Kipindi hiki tayari kimefungwa.' });
            } catch (_) {
                return res.status(503).json({ success: false, connectionStatus: 'unknown', message: 'Muunganisho hauwezi kuthibitishwa kwa sasa.' });
            }

        } catch (error) {
            console.error('❌ Disconnect error:', error);
            return res.status(503).json({
                success: false, 
                connectionStatus: 'unknown',
                message: 'Imeshindikana kukutoka kwenye mtandao.' 
            });
        }
    }
};

module.exports = hotspotController;
module.exports.helpers = {
    getRealClientMAC,
    getRealRouterID,
    getRealSSID,
    getRealLocation,
    formatRemainingTime,
    getCurrentPortalTarget
};
