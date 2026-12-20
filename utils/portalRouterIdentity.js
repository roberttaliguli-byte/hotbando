/**
 * Hotspot portal router-identity helpers — additive and read-only.
 *
 * Collects current portal request identity without falling back to the
 * customer's historical account binding.
 */

const { normalizeRouterId, RouterIdentityValidationError } = require('./routerIdentity');
const { getRedisClient, isRedisReady } = require('../config/redis');

const ROUTER_PUBLIC_IP_REDIS_KEY = 'hb:router_observed_public_ips';

/** Collect router-id candidates in the same precedence used elsewhere. */
function collectRouterCandidates({ query = {}, headers = {}, session = {}, user = {} } = {}) {
    const candidates = [
        query.routerID || query.routerid || query.router_id,
        headers['x-router-id'],
        session.routerID
    ];
    const result = [];
    for (const value of candidates) {
        if (!value) continue;
        let normalized;
        try {
            normalized = normalizeRouterId(value);
        } catch (error) {
            if (error instanceof RouterIdentityValidationError) continue; // never trust malformed ids
            throw error;
        }
        if (normalized && !result.includes(normalized)) result.push(normalized);
    }
    return result;
}

/**
 * Non-enforcing eligibility report for a registered router row.
 * `strict:true` additionally requires an active, non-offline, configured
 * router with a recent heartbeat. Default preserves today's behavior.
 */
function assessPortalRouter(row, { strict = false, now = Date.now(), maxAgeMs = 5 * 60 * 1000 } = {}) {
    if (!row) return { onWifi: false, reason: 'not_registered' };
    if (Number(row.is_active) === 0) return { onWifi: false, reason: 'inactive' };
    if (!strict) return { onWifi: true, reason: 'registered' };

    if (row.status === 'offline' || row.status === 'error' || row.status === 'maintenance') {
        return { onWifi: false, reason: 'router_offline' };
    }
    if (row.setup_status === 'pending' || row.setup_status === 'detected' || row.setup_status === 'failed') {
        return { onWifi: false, reason: 'router_not_configured' };
    }
    const seen = row.last_seen ? Date.parse(String(row.last_seen).replace(' ', 'T') + 'Z') : NaN;
    if (!Number.isFinite(seen) || now - seen > maxAgeMs) {
        return { onWifi: false, reason: 'heartbeat_stale' };
    }
    return { onWifi: true, reason: 'registered_online' };
}

const ROUTER_PUBLIC_IP_TTL_MS = 15 * 60 * 1000;
const observedRouterPublicIps = new Map();

function normalizePortalClientIp(value) {
    return String(value || '').trim().replace(/^::ffff:/i, '').toLowerCase();
}

function recordRouterObservedPublicIp(routerID, ip, now = Date.now()) {
    const cleanIp = normalizePortalClientIp(ip);
    if (!routerID || !cleanIp) return;
    const key = String(routerID);
    const entry = { ip: cleanIp, observedAt: now };
    observedRouterPublicIps.set(key, entry);
    if (observedRouterPublicIps.size > 2000) {
        const oldestKey = observedRouterPublicIps.keys().next().value;
        if (oldestKey !== undefined) observedRouterPublicIps.delete(oldestKey);
    }
    try {
        if (typeof isRedisReady === 'function' && isRedisReady()) {
            const redis = getRedisClient();
            if (redis && typeof redis.hset === 'function') {
                redis.hset(ROUTER_PUBLIC_IP_REDIS_KEY, key, JSON.stringify(entry)).catch(() => {});
            }
        }
    } catch (_) {}
}

function isRouterObservedPublicIp(routerID, ip, { now = Date.now(), maxAgeMs = ROUTER_PUBLIC_IP_TTL_MS } = {}) {
    const cleanIp = normalizePortalClientIp(ip);
    if (!routerID || !cleanIp) return false;
    const entry = observedRouterPublicIps.get(String(routerID));
    if (!entry) return false;
    if (now - entry.observedAt > maxAgeMs) {
        observedRouterPublicIps.delete(String(routerID));
        return false;
    }
    return entry.ip === cleanIp;
}

async function hydrateObservedRouterPublicIps({ now = Date.now(), maxAgeMs = ROUTER_PUBLIC_IP_TTL_MS } = {}) {
    try {
        if (typeof isRedisReady !== 'function' || !isRedisReady()) return 0;
        const redis = getRedisClient();
        if (!redis || typeof redis.hgetall !== 'function') return 0;
        const entries = await redis.hgetall(ROUTER_PUBLIC_IP_REDIS_KEY);
        if (!entries || typeof entries !== 'object') return 0;
        let loaded = 0;
        for (const [routerID, raw] of Object.entries(entries)) {
            try {
                const parsed = JSON.parse(raw);
                const cleanIp = normalizePortalClientIp(parsed?.ip);
                const observedAt = Number(parsed?.observedAt || 0);
                if (!cleanIp || !Number.isFinite(observedAt) || now - observedAt > maxAgeMs) continue;
                observedRouterPublicIps.set(String(routerID), { ip: cleanIp, observedAt });
                loaded += 1;
            } catch (_) {}
        }
        return loaded;
    } catch (_) {
        return 0;
    }
}

async function isRouterObservedPublicIpAsync(routerID, ip, { now = Date.now(), maxAgeMs = ROUTER_PUBLIC_IP_TTL_MS } = {}) {
    if (isRouterObservedPublicIp(routerID, ip, { now, maxAgeMs })) return true;
    const cleanIp = normalizePortalClientIp(ip);
    if (!routerID || !cleanIp) return false;
    try {
        if (typeof isRedisReady !== 'function' || !isRedisReady()) return false;
        const redis = getRedisClient();
        if (!redis || typeof redis.hget !== 'function') return false;
        const raw = await redis.hget(ROUTER_PUBLIC_IP_REDIS_KEY, String(routerID));
        if (!raw) return false;
        const parsed = JSON.parse(raw);
        const storedIp = normalizePortalClientIp(parsed?.ip);
        const observedAt = Number(parsed?.observedAt || 0);
        if (!storedIp || !Number.isFinite(observedAt) || now - observedAt > maxAgeMs) return false;
        observedRouterPublicIps.set(String(routerID), { ip: storedIp, observedAt });
        return storedIp === cleanIp;
    } catch (_) {
        return false;
    }
}

function findRouterByObservedPublicIp(ip, { now = Date.now(), maxAgeMs = ROUTER_PUBLIC_IP_TTL_MS } = {}) {
    const cleanIp = normalizePortalClientIp(ip);
    if (!cleanIp) return null;
    let matchedRouterId = null;
    for (const [routerID, entry] of observedRouterPublicIps.entries()) {
        if (now - entry.observedAt > maxAgeMs) {
            observedRouterPublicIps.delete(routerID);
            continue;
        }
        if (entry.ip === cleanIp) {
            matchedRouterId = routerID;
        }
    }
    return matchedRouterId;
}

async function findRouterByObservedPublicIpAsync(ip, { now = Date.now(), maxAgeMs = ROUTER_PUBLIC_IP_TTL_MS } = {}) {
    const cached = findRouterByObservedPublicIp(ip, { now, maxAgeMs });
    if (cached) return cached;
    await hydrateObservedRouterPublicIps({ now, maxAgeMs });
    return findRouterByObservedPublicIp(ip, { now, maxAgeMs });
}

function clearObservedRouterPublicIps() {
    observedRouterPublicIps.clear();
}

module.exports = {
    collectRouterCandidates,
    assessPortalRouter,
    recordRouterObservedPublicIp,
    isRouterObservedPublicIp,
    isRouterObservedPublicIpAsync,
    findRouterByObservedPublicIp,
    findRouterByObservedPublicIpAsync,
    hydrateObservedRouterPublicIps,
    clearObservedRouterPublicIps
};
