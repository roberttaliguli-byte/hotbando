const Redis = require('ioredis');
const logger = require('../utils/logger');

const REDIS_ENABLED = process.env.REDIS_ENABLED === 'true';

let redisClient = null;
const redisState = {
    enabled: REDIS_ENABLED,
    required: String(process.env.REDIS_REQUIRED || '').toLowerCase() === 'true',
    status: REDIS_ENABLED ? 'initializing' : 'disabled',
    lastError: null,
    reconnectAttempts: 0
};

if (REDIS_ENABLED) {
    redisClient = new Redis({
        host: process.env.REDIS_HOST || '127.0.0.1',
        port: parseInt(process.env.REDIS_PORT || '6379', 10),
        password: process.env.REDIS_PASSWORD || undefined,
        db: parseInt(process.env.REDIS_DB || '0', 10),
        keyPrefix: 'hotbando:',
        retryStrategy: (times) => {
            redisState.reconnectAttempts = times;
            const delay = Math.min(times * 100, 3000);
            return delay;
        },
        maxRetriesPerRequest: 3,
        connectTimeout: parseInt(process.env.REDIS_CONNECT_TIMEOUT_MS || '3000', 10),
        enableReadyCheck: true,
        lazyConnect: true,
    });

    redisClient.on('connect', () => {
        redisState.status = 'connecting';
        logger.info('Redis connecting...');
    });

    redisClient.on('ready', () => {
        redisState.status = 'ready';
        redisState.lastError = null;
        redisState.reconnectAttempts = 0;
        logger.info('Redis ready');
    });

    redisClient.on('error', (err) => {
        redisState.lastError = err.message;
        if (redisState.status !== 'closed') {
            redisState.status = 'degraded';
        }
        logger.error('Redis error:', err.message);
    });

    redisClient.on('close', () => {
        if (redisState.status !== 'closing') {
            redisState.status = 'closed';
        }
        logger.warn('Redis connection closed');
    });

    // Connect-redis v9 passes { expiration: { type, value } } as options to set().
    // ioredis expects (key, value, 'EX', ttl). Wraps set() to translate.
    const origSet = redisClient.set.bind(redisClient);
    redisClient.set = function setWrap(key, val, opts, cb) {
        if (opts && opts.expiration) {
            const { type, value } = opts.expiration;
            if (cb) return origSet(key, val, type, value, cb);
            return origSet(key, val, type, value);
        }
        if (cb) return origSet(key, val, opts, cb);
        return origSet(key, val, opts);
    };
}

async function connectRedis() {
    if (redisClient && REDIS_ENABLED) {
        try {
            await redisClient.connect();
            logger.info('Redis connected');
            return true;
        } catch (err) {
            redisState.status = 'degraded';
            redisState.lastError = err.message;
            logger.warn('Redis connection failed (non-fatal):', err.message);
            return false;
        }
    }
    return false;
}

async function disconnectRedis() {
    if (!redisClient) return;
    redisState.status = 'closing';
    try {
        await redisClient.quit();
    } catch (_) {
        try {
            redisClient.disconnect();
        } catch (__) {}
    } finally {
        redisState.status = 'closed';
    }
}

function getRedisClient() {
    return redisClient;
}

function isRedisReady() {
    return Boolean(REDIS_ENABLED && redisClient && redisClient.status === 'ready');
}

function getRedisState() {
    return {
        ...redisState,
        clientStatus: redisClient?.status || (REDIS_ENABLED ? 'uninitialized' : 'disabled')
    };
}

module.exports = {
    redisClient,
    connectRedis,
    disconnectRedis,
    getRedisClient,
    isRedisReady,
    getRedisState,
    REDIS_ENABLED,
};
