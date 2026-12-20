const mysql = require('mysql2');
const logger = require('../utils/logger');

const VALID_TIMEZONE_REGEX = /^(?:Z|UTC|[+-](?:0\d|1[0-4]):[0-5]\d)$/i;

function resolveSessionTimeZone(raw = process.env.DB_SESSION_TIMEZONE || '+03:00') {
    const candidate = String(raw || '+03:00').trim();
    if (VALID_TIMEZONE_REGEX.test(candidate)) {
        return candidate.toUpperCase() === 'Z' ? 'UTC' : candidate;
    }
    logger.warn('Invalid DB_SESSION_TIMEZONE format; falling back to +03:00', { valueLength: candidate.length });
    return '+03:00';
}

const DB_SESSION_TIMEZONE = resolveSessionTimeZone();
const DB_CONNECT_TIMEOUT_MS = Math.max(500, parseInt(process.env.DB_CONNECT_TIMEOUT_MS || '5000', 10) || 5000);
const DB_POOL_SIZE = Math.max(1, parseInt(process.env.DB_POOL_SIZE || '10', 10) || 10);
const DB_QUEUE_LIMIT = Math.max(0, parseInt(process.env.DB_QUEUE_LIMIT || '0', 10) || 0);

const poolOptions = {
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '3306', 10),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'hotbando',
    waitForConnections: true,
    connectionLimit: DB_POOL_SIZE,
    queueLimit: DB_QUEUE_LIMIT,
    connectTimeout: DB_CONNECT_TIMEOUT_MS,
    charset: 'utf8mb4',
    // mysql2 serializes JS Dates using this offset. It must match the session
    // time_zone below: otherwise a Date written at UTC 16:00 is stored as
    // 16:00 while SQL NOW() reports 19:00, making live sessions look expired.
    timezone: DB_SESSION_TIMEZONE,
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
};

const pool = mysql.createPool(poolOptions);

// The app writes dates in its own clock (TZ=Africa/Dar_es_Salaam). Keep each
// connection's session clock on the same offset so NOW() in SQL matches them.
pool.on('connection', (connection) => {
    connection.query('SET time_zone = ?', [DB_SESSION_TIMEZONE], (err) => {
        if (err) {
            logger.warn('Failed to set MySQL session time_zone', {
                code: err.code || null,
                category: classifyDbError(err)
            });
        }
    });
});

const dbState = {
    ready: false,
    status: 'initializing',
    attempts: 0,
    lastErrorCode: null,
    lastErrorCategory: null,
    lastErrorMessage: null,
    lastCheckedAt: null,
    recoveredAt: null,
    closed: false
};

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const TRANSIENT_ERROR_CODES = new Set([
    'ECONNREFUSED',
    'ECONNRESET',
    'ETIMEDOUT',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'EAI_AGAIN',
    'EPIPE',
    'PROTOCOL_CONNECTION_LOST',
    'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
    'DB_PING_TIMEOUT'
]);

const POOL_EXHAUSTED_CODES = new Set([
    'ER_CON_COUNT_ERROR',
    'POOL_ENQUEUELIMIT',
    'POOL_ACQUIRE_TIMEOUT'
]);

const AUTH_ERROR_CODES = new Set([
    'ER_ACCESS_DENIED_ERROR',
    'ER_DBACCESS_DENIED_ERROR',
    'ER_ACCESS_DENIED_NO_PASSWORD_ERROR',
    'ER_NOT_SUPPORTED_AUTH_MODE'
]);

const CONFIG_ERROR_CODES = new Set([
    'ER_BAD_DB_ERROR',
    'ENOTFOUND',
    'EADDRNOTAVAIL'
]);

const SCHEMA_ERROR_CODES = new Set([
    'ER_NO_SUCH_TABLE',
    'ER_BAD_FIELD_ERROR',
    'ER_PARSE_ERROR',
    'ER_DUP_ENTRY',
    'ER_NO_REFERENCED_ROW_2',
    'ER_ROW_IS_REFERENCED_2'
]);

function classifyDbError(error) {
    if (!error) return 'unknown_error';
    const code = String(error.code || error.errno || '').toUpperCase();
    const message = String(error.message || '');

    if (code === 'POOL_CLOSED' || /Pool is closed/i.test(message)) return 'pool_closed';
    if (AUTH_ERROR_CODES.has(code) || /Access denied for user/i.test(message)) return 'auth_error';
    if (CONFIG_ERROR_CODES.has(code) || /Unknown database/i.test(message)) return 'config_error';
    if (SCHEMA_ERROR_CODES.has(code)) return 'schema_error';
    if (POOL_EXHAUSTED_CODES.has(code) || /Queue limit reached|Too many connections/i.test(message)) return 'pool_exhausted';
    if (
        TRANSIENT_ERROR_CODES.has(code)
        || /ECONNREFUSED|ECONNRESET|ETIMEDOUT|Connection lost|connect ETIMEDOUT/i.test(message)
    ) {
        return 'transient_error';
    }
    return 'unknown_error';
}

function isRetryableDbError(error) {
    const category = classifyDbError(error);
    return category === 'transient_error' || category === 'pool_exhausted';
}

function sanitizeDbMessage(error) {
    const category = classifyDbError(error);
    switch (category) {
        case 'auth_error':
            return 'Database authentication failed';
        case 'config_error':
            return 'Database configuration or target is invalid';
        case 'pool_exhausted':
            return 'Database connection pool exhausted';
        case 'pool_closed':
            return 'Database connection pool is closed';
        case 'schema_error':
            return 'Database schema error';
        case 'transient_error':
            return 'Database connection temporarily unavailable';
        default:
            return error?.code ? `Database error (${error.code})` : 'Database connection unavailable';
    }
}

pool.on('error', (err) => {
    markDatabaseDegraded(err);
    logger.warn('MySQL pool error event', {
        code: err?.code || null,
        category: classifyDbError(err)
    });
});

function markDatabaseReady() {
    if (dbState.closed) return;
    const wasDegraded = dbState.status === 'degraded' || (dbState.attempts > 1 && !dbState.ready);
    dbState.ready = true;
    dbState.status = 'ready';
    dbState.lastErrorCode = null;
    dbState.lastErrorCategory = null;
    dbState.lastErrorMessage = null;
    dbState.lastCheckedAt = new Date().toISOString();
    if (wasDegraded) {
        dbState.recoveredAt = dbState.lastCheckedAt;
    }
}

function markDatabaseDegraded(error) {
    if (dbState.closed) {
        dbState.ready = false;
        return;
    }
    dbState.ready = false;
    dbState.status = 'degraded';
    dbState.lastErrorCode = error?.code || error?.errno || 'DB_UNAVAILABLE';
    dbState.lastErrorCategory = classifyDbError(error);
    dbState.lastErrorMessage = sanitizeDbMessage(error);
    dbState.lastCheckedAt = new Date().toISOString();
}

function getDatabaseReadiness() {
    return { ...dbState };
}

function isDatabaseReady() {
    return dbState.ready === true && dbState.closed !== true;
}

const promisePool = pool.promise();

// Wrap promisePool.execute / query so queries cannot silently run on a closed
// pool and transient connection errors update readiness state immediately.
function wrapPoolQueryMethod(methodName) {
    const orig = promisePool[methodName].bind(promisePool);
    promisePool[methodName] = async function wrappedDbCall(...args) {
        if (dbState.closed) {
            const err = new Error('Database connection pool is closed');
            err.code = 'POOL_CLOSED';
            throw err;
        }
        try {
            const res = await orig(...args);
            if (!dbState.ready && dbState.status === 'degraded') {
                markDatabaseReady();
            }
            return res;
        } catch (err) {
            if (isRetryableDbError(err) || classifyDbError(err) === 'auth_error' || classifyDbError(err) === 'config_error') {
                markDatabaseDegraded(err);
            }
            throw err;
        }
    };
}

wrapPoolQueryMethod('execute');
wrapPoolQueryMethod('query');

async function pingDatabase(executor = promisePool, timeoutMs = 4000) {
    if (dbState.closed && executor === promisePool) {
        const err = new Error('Database connection pool is closed');
        err.code = 'POOL_CLOSED';
        throw err;
    }
    let timer = null;
    let timedOut = false;
    const pingWork = (async () => {
        const connection = await executor.getConnection();
        let queryFailed = false;
        try {
            await connection.query('SELECT 1');
            if (!timedOut) markDatabaseReady();
            return true;
        } catch (error) {
            queryFailed = true;
            if (typeof connection.destroy === 'function') {
                connection.destroy();
            }
            markDatabaseDegraded(error);
            throw error;
        } finally {
            if (!queryFailed && typeof connection.release === 'function') {
                connection.release();
            }
        }
    })();

    const boundedTimeout = Math.max(50, Number(timeoutMs) || 4000);
    try {
        return await Promise.race([
            pingWork,
            new Promise((_, reject) => {
                timer = setTimeout(() => {
                    timedOut = true;
                    const timeoutErr = new Error(`Database ping timed out after ${boundedTimeout}ms`);
                    timeoutErr.code = 'DB_PING_TIMEOUT';
                    markDatabaseDegraded(timeoutErr);
                    reject(timeoutErr);
                }, boundedTimeout);
                if (typeof timer.unref === 'function') timer.unref();
            })
        ]);
    } finally {
        if (timer) clearTimeout(timer);
        pingWork.catch(() => {});
    }
}

/**
 * Verify MySQL connectivity using bounded exponential backoff so transient
 * container startup ordering races after a host reboot recover without exit,
 * while non-retryable auth/configuration errors fail fast.
 */
async function initDatabaseWithRetry({
    maxRetries = 8,
    baseDelayMs = 250,
    maxDelayMs = 4000,
    totalTimeoutMs = 30000,
    pingTimeoutMs = 4000,
    sleep = defaultSleep,
    executor = promisePool,
    signal = null
} = {}) {
    if (executor === promisePool) {
        dbState.closed = false;
    }
    const boundedRetries = Math.max(0, Math.min(Number(maxRetries) || 0, 20));
    const deadlineMs = Date.now() + Math.max(100, Number(totalTimeoutMs) || 30000);
    let lastError = null;

    for (let attempt = 0; attempt <= boundedRetries; attempt++) {
        if (signal?.aborted || dbState.closed) {
            const abortErr = new Error('Database startup initialization aborted');
            abortErr.code = 'STARTUP_ABORTED';
            return { ready: false, attempts: attempt, error: abortErr, aborted: true, category: 'aborted' };
        }
        dbState.attempts = attempt + 1;
        try {
            const pingFn = typeof promisePool.pingDatabase === 'function' ? promisePool.pingDatabase : pingDatabase;
            await pingFn(executor, pingTimeoutMs);
            if (attempt > 0) {
                logger.info('Database connection recovered after startup retry', {
                    attempts: dbState.attempts
                });
            } else {
                logger.info('Database connected successfully');
            }
            return { ready: true, attempts: dbState.attempts };
        } catch (error) {
            lastError = error;
            markDatabaseDegraded(error);
            const category = classifyDbError(error);
            const remainingBudgetMs = deadlineMs - Date.now();
            const canRetry = attempt < boundedRetries && isRetryableDbError(error) && remainingBudgetMs > 0;
            if (!canRetry) {
                logger.error('Database connection failed', {
                    attempts: dbState.attempts,
                    category,
                    retryable: isRetryableDbError(error),
                    code: error?.code || null,
                    message: sanitizeDbMessage(error)
                });
                return { ready: false, attempts: dbState.attempts, error, category, retryable: isRetryableDbError(error) };
            }
            const rawDelay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
            const delayMs = sleep === defaultSleep ? Math.min(rawDelay, remainingBudgetMs) : rawDelay;
            logger.warn('Database connection unavailable; retrying with backoff', {
                attempt: attempt + 1,
                maxRetries: boundedRetries,
                delayMs,
                category,
                code: error.code || null
            });
            await sleep(delayMs);
        }
    }

    return {
        ready: false,
        attempts: dbState.attempts,
        error: lastError,
        category: classifyDbError(lastError),
        retryable: isRetryableDbError(lastError)
    };
}

async function closePool() {
    if (dbState.closed) return;
    dbState.closed = true;
    dbState.ready = false;
    dbState.status = 'closing';
    dbState.lastCheckedAt = new Date().toISOString();
    try {
        await promisePool.end();
    } finally {
        dbState.status = 'closed';
        dbState.lastCheckedAt = new Date().toISOString();
    }
}

promisePool.initDatabaseWithRetry = initDatabaseWithRetry;
promisePool.pingDatabase = pingDatabase;
promisePool.getDatabaseReadiness = getDatabaseReadiness;
promisePool.isDatabaseReady = isDatabaseReady;
promisePool.markDatabaseReady = markDatabaseReady;
promisePool.markDatabaseDegraded = markDatabaseDegraded;
promisePool.isRetryableDbError = isRetryableDbError;
promisePool.classifyDbError = classifyDbError;
promisePool.sanitizeDbMessage = sanitizeDbMessage;
promisePool.closePool = closePool;
promisePool.sessionTimeZone = DB_SESSION_TIMEZONE;
promisePool.poolOptions = poolOptions;

module.exports = promisePool;
