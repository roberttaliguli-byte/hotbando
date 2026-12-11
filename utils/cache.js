const { getRedisClient, isRedisReady } = require('../config/redis');

const memoryStore = new Map();
const MEMORY_TTL = 30000;

class Cache {
    activeRedis() {
        if (typeof isRedisReady === 'function' && isRedisReady()) {
            return typeof getRedisClient === 'function' ? getRedisClient() : null;
        }
        return null;
    }

    async get(key) {
        const redis = this.activeRedis();
        if (redis) {
            try {
                const val = await redis.get(key);
                if (val !== null && val !== undefined) return JSON.parse(val);
            } catch {
                // Fall back to in-memory cache when Redis fails transiently.
            }
        }
        const item = memoryStore.get(key);
        if (!item) return null;
        if (Date.now() > item.expiry) {
            memoryStore.delete(key);
            return null;
        }
        return item.value;
    }

    async set(key, value, ttlMs = MEMORY_TTL) {
        const redis = this.activeRedis();
        if (redis) {
            try {
                await redis.setex(key, Math.max(1, Math.ceil(ttlMs / 1000)), JSON.stringify(value));
                return;
            } catch {
                // Fall back to in-memory store so callers do not fail on Redis outages.
            }
        }
        memoryStore.set(key, { value, expiry: Date.now() + ttlMs });
    }

    async del(key) {
        const redis = this.activeRedis();
        if (redis) {
            try {
                await redis.del(key);
            } catch {
            }
        }
        memoryStore.delete(key);
    }

    async remember(key, ttlMs, fetchFn) {
        const cached = await this.get(key);
        if (cached !== null) return cached;
        const value = await fetchFn();
        await this.set(key, value, ttlMs);
        return value;
    }

    async clear(pattern) {
        const redis = this.activeRedis();
        if (redis && pattern) {
            try {
                const keys = await redis.keys(pattern);
                if (keys.length > 0) {
                    await redis.del(keys);
                }
            } catch {
            }
        }
        if (pattern) {
            for (const key of memoryStore.keys()) {
                if (key.includes(pattern.replace('*', ''))) {
                    memoryStore.delete(key);
                }
            }
        } else {
            memoryStore.clear();
        }
    }
}

const cache = new Cache();

module.exports = cache;
