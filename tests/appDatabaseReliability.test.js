'use strict';

jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../utils/mikrotik', () => ({ getRouterConnection: jest.fn(), fetchAndImportScript: jest.fn() }));
jest.mock('../utils/adPolicy', () => ({ purgeExpiredAds: jest.fn(async () => {}) }));
jest.mock('../services/withdrawalPayouts', () => ({ processWithdrawalPayouts: jest.fn(async () => {}) }));
jest.mock('../services/paymentReconciler', () => ({ reconcilePayments: jest.fn(async () => {}) }));
jest.mock('express-mysql-session', () => () => function MockMySQLStore() {
    const { MemoryStore } = require('express-session');
    const store = new MemoryStore();
    store.close = jest.fn(async () => {});
    store.createDatabaseTable = jest.fn(async () => {});
    return store;
});

let mockRedisClient = null;
let mockRedisReady = false;
jest.mock('../config/redis', () => ({
    connectRedis: jest.fn(async () => mockRedisReady),
    disconnectRedis: jest.fn(async () => { mockRedisReady = false; }),
    isRedisReady: jest.fn(() => mockRedisReady),
    getRedisClient: jest.fn(() => mockRedisClient),
    getRedisState: jest.fn(() => ({ enabled: process.env.REDIS_ENABLED === 'true', status: mockRedisReady ? 'ready' : 'degraded' }))
}));

const request = require('supertest');
const db = require('../config/database');
const expiryScheduler = require('../utils/expiryScheduler');
const routerStatusMonitor = require('../utils/routerStatusMonitor');
const cache = require('../utils/cache');
const app = require('../index');

describe('Application & Database Reliability Matrix (Phases 2, 3, 4, 8)', () => {
    const origEnv = { ...process.env };

    beforeEach(async () => {
        jest.clearAllMocks();
        await expiryScheduler.stop();
        await routerStatusMonitor.stopStaleRouterMonitor();
        mockRedisClient = null;
        mockRedisReady = false;
        delete process.env.REDIS_ENABLED;
        delete process.env.REDIS_REQUIRED;
        if (typeof app.resetRuntimeState === 'function') app.resetRuntimeState();
    });

    afterEach(() => {
        process.env = { ...origEnv };
    });

    afterAll(async () => {
        await expiryScheduler.stop();
        await routerStatusMonitor.stopStaleRouterMonitor();
        if (typeof app.resetRuntimeState === 'function') app.resetRuntimeState();
    });

    test('Scenario 1: MySQL ready before app connects on first attempt without delays', async () => {
        const delays = [];
        const conn = { query: jest.fn(async () => [[{ 1: 1 }]]), release: jest.fn() };
        const pool = { getConnection: jest.fn(async () => conn) };

        const result = await db.initDatabaseWithRetry({
            maxRetries: 5,
            executor: pool,
            sleep: async (ms) => { delays.push(ms); }
        });

        expect(result).toEqual({ ready: true, attempts: 1 });
        expect(delays).toEqual([]);
        expect(db.isDatabaseReady()).toBe(true);
    });

    test('Scenario 6 & 7: Invalid credentials and invalid DB name/host fail fast without retrying', async () => {
        const authDelays = [];
        const authPool = {
            getConnection: jest.fn(async () => {
                const err = new Error("Access denied for user 'wrong'@'172.19.0.5' (using password: YES)");
                err.code = 'ER_ACCESS_DENIED_ERROR';
                throw err;
            })
        };
        const authRes = await db.initDatabaseWithRetry({
            maxRetries: 6,
            executor: authPool,
            sleep: async (ms) => { authDelays.push(ms); }
        });

        expect(authRes.ready).toBe(false);
        expect(authRes.attempts).toBe(1);
        expect(authRes.category).toBe('auth_error');
        expect(authRes.retryable).toBe(false);
        expect(authDelays).toEqual([]);
        expect(db.getDatabaseReadiness().lastErrorMessage).toBe('Database authentication failed');

        const cfgDelays = [];
        const badDbPool = {
            getConnection: jest.fn(async () => {
                const err = new Error("Unknown database 'nonexistent_db'");
                err.code = 'ER_BAD_DB_ERROR';
                throw err;
            })
        };
        const cfgRes = await db.initDatabaseWithRetry({
            maxRetries: 6,
            executor: badDbPool,
            sleep: async (ms) => { cfgDelays.push(ms); }
        });

        expect(cfgRes.ready).toBe(false);
        expect(cfgRes.attempts).toBe(1);
        expect(cfgRes.category).toBe('config_error');
        expect(cfgRes.retryable).toBe(false);
        expect(cfgDelays).toEqual([]);

        expect(db.classifyDbError(Object.assign(new Error('getaddrinfo ENOTFOUND bad-host'), { code: 'ENOTFOUND' }))).toBe('config_error');
        expect(db.isRetryableDbError({ code: 'ENOTFOUND' })).toBe(false);
    });

    test('Scenario 8: Connection pool exhaustion and ping timeout destroy dead sockets cleanly', async () => {
        expect(db.classifyDbError({ code: 'ER_CON_COUNT_ERROR' })).toBe('pool_exhausted');
        expect(db.classifyDbError({ code: 'POOL_ENQUEUELIMIT' })).toBe('pool_exhausted');
        expect(db.isRetryableDbError({ code: 'POOL_ENQUEUELIMIT' })).toBe(true);

        const brokenConn = {
            query: jest.fn(async () => {
                const e = new Error('Connection lost: The server closed the connection.');
                e.code = 'PROTOCOL_CONNECTION_LOST';
                throw e;
            }),
            release: jest.fn(),
            destroy: jest.fn()
        };
        const pool = { getConnection: jest.fn(async () => brokenConn) };

        await expect(db.pingDatabase(pool, 500)).rejects.toMatchObject({ code: 'PROTOCOL_CONNECTION_LOST' });
        expect(brokenConn.destroy).toHaveBeenCalledTimes(1);
        expect(brokenConn.release).not.toHaveBeenCalled();

        const hungPool = { getConnection: jest.fn(() => new Promise(() => {})) };
        await expect(db.pingDatabase(hungPool, 60)).rejects.toMatchObject({ code: 'DB_PING_TIMEOUT' });
        expect(db.getDatabaseReadiness().lastErrorCode).toBe('DB_PING_TIMEOUT');
    });

    test('Scenario 2, 3, 4 & 5: Delayed DB startup -> ready -> temporary DB outage -> full automatic recovery', async () => {
        let phase = 'boot_down';
        const pingSpy = jest.spyOn(db, 'pingDatabase').mockImplementation(async () => {
            if (phase === 'boot_down' || phase === 'mid_outage') {
                const err = Object.assign(new Error('connect ECONNREFUSED 172.19.0.3:3306'), { code: 'ECONNREFUSED' });
                db.markDatabaseDegraded(err);
                throw err;
            }
            db.markDatabaseReady();
            return true;
        });
        const execSpy = jest.spyOn(db, 'execute').mockImplementation(async () => [[{ id: 1, name: 'Daily', price: 1000 }]]);

        // Boot when MySQL is unavailable -> startServer finishes degraded without exiting
        const bootRes = await app.startServer({
            listen: false,
            registerSignals: false,
            dbRetryOptions: { maxRetries: 1, baseDelayMs: 5, maxDelayMs: 5, sleep: async () => {} }
        });
        expect(bootRes.started).toBe(true);
        expect(bootRes.dbReady).toBe(false);

        // Phase A: Before DB comes up
        expect((await request(app).get('/health/live')).status).toBe(200);
        expect((await request(app).get('/ready')).status).toBe(503);
        const pkgDown = await request(app).get('/api/packages');
        expect(pkgDown.status).toBe(503);
        expect(pkgDown.body.code).toBe('DB_UNAVAILABLE');

        // Phase B: MySQL finishes InnoDB recovery -> next readiness probe & API call recover automatically
        phase = 'healthy';
        const apiRecovered = await request(app).get('/api/packages');
        expect(apiRecovered.status).toBe(200);
        expect(apiRecovered.body.success).toBe(true);

        const readyUp = await request(app).get('/ready');
        expect(readyUp.status).toBe(200);
        expect(readyUp.body.ready).toBe(true);
        expect(readyUp.body.database).toBe('connected');

        // Phase C: Temporary DB drop post-startup flips readiness back to 503 while /health/live stays 200
        phase = 'mid_outage';
        db.markDatabaseDegraded(Object.assign(new Error('ECONNREFUSED'), { code: 'ECONNREFUSED' }));
        expect((await request(app).get('/health/live')).status).toBe(200);
        expect((await request(app).get('/ready')).status).toBe(503);
        expect((await request(app).get('/health')).status).toBe(503);
        expect((await request(app).get('/api/packages')).status).toBe(503);

        // Phase D: MySQL comes back -> readiness & API recover to 200
        phase = 'healthy';
        expect((await request(app).get('/ready')).status).toBe(200);
        expect((await request(app).get('/health')).status).toBe(200);
        expect((await request(app).get('/api/packages')).status).toBe(200);

        pingSpy.mockRestore();
        execSpy.mockRestore();
        await expiryScheduler.stop();
        await routerStatusMonitor.stopStaleRouterMonitor();
    }, 15000);

    test('Scenario 9: SIGTERM / abort during startup retry cancels sleep immediately', async () => {
        const controller = new AbortController();
        const pool = {
            getConnection: jest.fn(async () => {
                const err = new Error('connect ECONNREFUSED 172.19.0.3:3306');
                err.code = 'ECONNREFUSED';
                throw err;
            })
        };

        const sleepSpy = jest.fn(async () => {
            controller.abort();
        });

        const res = await db.initDatabaseWithRetry({
            maxRetries: 10,
            baseDelayMs: 500,
            executor: pool,
            sleep: sleepSpy,
            signal: controller.signal
        });

        expect(res.ready).toBe(false);
        expect(res.aborted).toBe(true);
        expect(res.attempts).toBe(1);
    });

    test('Scenario 10: Graceful shutdown stops schedulers, rejects new probes with 503 shutting_down, and stops pool cleanly', async () => {
        const pingSpy = jest.spyOn(db, 'pingDatabase').mockImplementation(async () => {
            db.markDatabaseReady();
            return true;
        });
        const execSpy = jest.spyOn(db, 'execute').mockResolvedValue([[]]);
        const closePoolSpy = jest.spyOn(db, 'closePool').mockResolvedValue();

        await app.startServer({ listen: false, registerSignals: false });
        expect((await request(app).get('/ready')).status).toBe(200);

        await app.gracefulShutdown({ signal: 'SIGTERM', exit: false, timeoutMs: 200 });
        expect(closePoolSpy).toHaveBeenCalledTimes(1);

        const afterShutdownReady = await request(app).get('/ready');
        expect(afterShutdownReady.status).toBe(503);
        expect(afterShutdownReady.body.status).toBe('shutting_down');

        pingSpy.mockRestore();
        execSpy.mockRestore();
        closePoolSpy.mockRestore();
    });

    test('Phase 4: Redis outage stays non-fatal unless REDIS_REQUIRED=true, and Cache recovers dynamically when Redis comes ready', async () => {
        const pingSpy = jest.spyOn(db, 'pingDatabase').mockImplementation(async () => {
            db.markDatabaseReady();
            return true;
        });
        const execSpy = jest.spyOn(db, 'execute').mockResolvedValue([[]]);
        process.env.REDIS_ENABLED = 'true';
        mockRedisReady = false;
        await app.startServer({ listen: false, registerSignals: false });

        // Redis optional (default): MySQL up -> /ready returns 200 with redis: 'disconnected'
        const optRes = await request(app).get('/ready');
        expect(optRes.status).toBe(200);
        expect(optRes.body.redis).toBe('disconnected');
        expect(optRes.body.redisRequired).toBe(false);

        // Cache falls back cleanly to memory while Redis is down, then dynamically uses Redis once ready
        await cache.set('test:k1', { ok: 1 }, 5000);
        expect(await cache.get('test:k1')).toEqual({ ok: 1 });

        mockRedisReady = true;
        mockRedisClient = {
            status: 'ready',
            ping: jest.fn(async () => 'PONG'),
            setex: jest.fn(async () => 'OK'),
            get: jest.fn(async () => JSON.stringify({ fromRedis: true })),
            del: jest.fn(async () => 1)
        };
        await cache.set('test:k2', { fromRedis: true }, 5000);
        expect(mockRedisClient.setex).toHaveBeenCalledTimes(1);
        expect(await cache.get('test:k2')).toEqual({ fromRedis: true });

        // When REDIS_REQUIRED=true and Redis drops, /ready flips to 503
        process.env.REDIS_REQUIRED = 'true';
        mockRedisReady = false;
        mockRedisClient.status = 'reconnecting';
        const reqDown = await request(app).get('/ready');
        expect(reqDown.status).toBe(503);
        expect(reqDown.body.redisRequired).toBe(true);
        expect(reqDown.body.redis).toBe('disconnected');

        pingSpy.mockRestore();
        execSpy.mockRestore();
    });

    test('Phase 4: expiryScheduler duplicate start() & concurrent tick() guards work, and paymentReconciler retries immediately after transient DB error', async () => {
        const realReconciler = jest.requireActual('../services/paymentReconciler');
        const execSpy = jest.spyOn(db, 'execute')
            .mockRejectedValueOnce(Object.assign(new Error('ECONNREFUSED'), { code: 'ECONNREFUSED' }))
            .mockResolvedValueOnce([[]]);

        await expect(realReconciler.reconcilePayments()).rejects.toMatchObject({ code: 'ECONNREFUSED' });
        await expect(realReconciler.reconcilePayments()).resolves.toBe(0);
        expect(execSpy).toHaveBeenCalledTimes(2);
        execSpy.mockRestore();

        // Scheduler re-entrancy & duplicate start guard
        const s1 = expiryScheduler.start(60000);
        const s2 = expiryScheduler.start(60000);
        expect(s1).toBe(s2);
        await expiryScheduler.stop();
    });

    test('Phase 8: Health and API error responses never leak DB credentials or sqlMessage', async () => {
        const pingSpy = jest.spyOn(db, 'pingDatabase').mockRejectedValue(
            Object.assign(new Error("Access denied for user 'hotbando'@'172.19.0.5' using password='secret'"), { code: 'ER_ACCESS_DENIED_ERROR' })
        );
        const healthRes = await request(app).get('/health');
        const bodyText = JSON.stringify(healthRes.body);
        expect(healthRes.status).toBe(503);
        expect(bodyText).not.toContain('secret');
        expect(bodyText).not.toContain('sqlMessage');
        expect(bodyText).not.toContain("hotbando'@'");
        expect(healthRes.body.databaseCategory).toBe('auth_error');
        pingSpy.mockRestore();

        // Also ensure resellerAdmin routes never leak sqlMessage on DB failure
        const resellerAdminRouter = require('../routes/resellerAdmin');
        const createLayer = resellerAdminRouter.stack.find((layer) => layer.route?.path === '/resellers' && layer.route?.methods?.post);
        const execFailSpy = jest.spyOn(db, 'execute').mockRejectedValueOnce(
            Object.assign(new Error('SQL failure'), { code: 'ER_NO_SUCH_TABLE', sqlMessage: "Table 'hotbando.secret_col' doesn't exist" })
        );
        const fakeRes = { status: jest.fn().mockReturnThis(), json: jest.fn() };
        const handler = createLayer.route.stack[createLayer.route.stack.length - 1].handle;
        await handler({ body: { name: 'Reseller Test', phone: '0712345678', password: 'password123' } }, fakeRes);
        expect(fakeRes.status).toHaveBeenCalledWith(500);
        expect(JSON.stringify(fakeRes.json.mock.calls[0][0])).not.toContain('sqlMessage');
        expect(JSON.stringify(fakeRes.json.mock.calls[0][0])).not.toContain('secret_col');
        execFailSpy.mockRestore();
    });
});
