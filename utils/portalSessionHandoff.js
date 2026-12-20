const crypto = require('crypto');
const { getRedisClient, isRedisReady } = require('../config/redis');

const HANDOFF_TTL_SECONDS = 15 * 60;
const REDIS_PREFIX = 'hb:session_handoff:';
const memoryStore = new Map();

function hashHandoffToken(token) {
    return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function pruneMemoryStore(now = Date.now()) {
    for (const [key, entry] of memoryStore.entries()) {
        if (!entry || entry.expiresAt <= now) memoryStore.delete(key);
    }
    while (memoryStore.size > 5000) {
        const oldest = memoryStore.keys().next().value;
        if (oldest !== undefined) memoryStore.delete(oldest);
        else break;
    }
}

/**
 * Issue a short-lived, single-use handoff token to transfer an authenticated
 * captive-portal WebView session into Chrome, Safari, or the installed PWA.
 */
async function issueSessionHandoff({ userId, routerID = null, mac = null, hotspotClientIP = null } = {}) {
    if (!userId) return null;
    const token = crypto.randomBytes(32).toString('base64url');
    const hash = hashHandoffToken(token);
    const payload = {
        userId: Number(userId),
        routerID: routerID ? String(routerID) : null,
        mac: mac ? String(mac) : null,
        hotspotClientIP: hotspotClientIP ? String(hotspotClientIP) : null,
        expiresAt: Date.now() + HANDOFF_TTL_SECONDS * 1000
    };

    pruneMemoryStore();
    memoryStore.set(hash, payload);

    try {
        if (typeof isRedisReady === 'function' && isRedisReady()) {
            const redis = getRedisClient();
            if (redis && typeof redis.set === 'function') {
                await redis.set(`${REDIS_PREFIX}${hash}`, JSON.stringify(payload), 'EX', HANDOFF_TTL_SECONDS);
            }
        }
    } catch (_) {}

    return { token, expiresInSeconds: HANDOFF_TTL_SECONDS };
}

/**
 * Atomically validate and consume a single-use session handoff token.
 */
async function consumeSessionHandoff(rawToken) {
    const token = String(rawToken || '').trim();
    if (!token || token.length < 24 || token.length > 256) return null;
    const hash = hashHandoffToken(token);
    const now = Date.now();

    let payload = null;
    try {
        if (typeof isRedisReady === 'function' && isRedisReady()) {
            const redis = getRedisClient();
            if (redis && typeof redis.get === 'function') {
                const raw = await redis.get(`${REDIS_PREFIX}${hash}`);
                if (raw) {
                    if (typeof redis.del === 'function') await redis.del(`${REDIS_PREFIX}${hash}`).catch(() => {});
                    payload = JSON.parse(raw);
                }
            }
        }
    } catch (_) {
        payload = null;
    }

    if (!payload && memoryStore.has(hash)) {
        payload = memoryStore.get(hash);
    }
    memoryStore.delete(hash);

    if (!payload || !payload.userId || Number(payload.expiresAt || 0) <= now) {
        return null;
    }
    return payload;
}

module.exports = {
    HANDOFF_TTL_SECONDS,
    issueSessionHandoff,
    consumeSessionHandoff
};
