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
jest.mock('../config/redis', () => ({
    connectRedis: jest.fn(async () => false),
    disconnectRedis: jest.fn(async () => {}),
    isRedisReady: jest.fn(() => false),
    getRedisClient: jest.fn(() => null),
    getRedisState: jest.fn(() => ({ enabled: false, status: 'disabled' }))
}));

const request = require('supertest');
const db = require('../config/database');
const expiryScheduler = require('../utils/expiryScheduler');
const app = require('../index');

describe('database startup resilience and readiness checks', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        if (typeof app.resetRuntimeState === 'function') app.resetRuntimeState();
    });

    afterAll(async () => {
        await expiryScheduler.stop();
        if (typeof app.resetRuntimeState === 'function') app.resetRuntimeState();
    });

    test('initDatabaseWithRetry recovers after transient ECONNREFUSED using bounded exponential backoff', async () => {
        const delays = [];
        let calls = 0;
        const fakeConn = {
            query: jest.fn(async () => [[{ 1: 1 }]]),
            release: jest.fn()
        };
        const fakePool = {
            getConnection: jest.fn(async () => {
                calls += 1;
                if (calls <= 2) {
                    const err = new Error('connect ECONNREFUSED 172.19.0.3:3306');
                    err.code = 'ECONNREFUSED';
                    throw err;
                }
                return fakeConn;
            })
        };

        const result = await db.initDatabaseWithRetry({
            maxRetries: 5,
            baseDelayMs: 50,
            maxDelayMs: 120,
            executor: fakePool,
            sleep: async (ms) => { delays.push(ms); }
        });

        expect(result.ready).toBe(true);
        expect(result.attempts).toBe(3);
        expect(delays).toEqual([50, 100]);
        expect(db.isDatabaseReady()).toBe(true);
        expect(db.getDatabaseReadiness().recoveredAt).toBeTruthy();
        expect(fakeConn.release).toHaveBeenCalledTimes(1);
    });

    test('initDatabaseWithRetry respects retry bounds and reports degraded readiness without crashing', async () => {
        const delays = [];
        const fakePool = {
            getConnection: jest.fn(async () => {
                const err = new Error('connect ECONNREFUSED 172.19.0.3:3306');
                err.code = 'ECONNREFUSED';
                throw err;
            })
        };

        const result = await db.initDatabaseWithRetry({
            maxRetries: 4,
            baseDelayMs: 100,
            maxDelayMs: 250,
            executor: fakePool,
            sleep: async (ms) => { delays.push(ms); }
        });

        expect(result.ready).toBe(false);
        expect(result.attempts).toBe(5);
        expect(delays).toEqual([100, 200, 250, 250]);
        expect(db.isDatabaseReady()).toBe(false);
        expect(db.getDatabaseReadiness().status).toBe('degraded');
        expect(db.getDatabaseReadiness().lastErrorCode).toBe('ECONNREFUSED');
    });

    test('expiryScheduler skips jobs cleanly when DB is down and resumes automatically after DB recovers', async () => {
        const err = new Error('connect ECONNREFUSED 172.19.0.3:3306');
        err.code = 'ECONNREFUSED';
        const pingSpy = jest.spyOn(db, 'pingDatabase').mockRejectedValueOnce(err);
        const disconnectSpy = jest.spyOn(expiryScheduler, 'disconnectExpiredUsers').mockResolvedValue();

        await expiryScheduler.tick();
        expect(disconnectSpy).not.toHaveBeenCalled();

        pingSpy.mockResolvedValueOnce(true);
        await expiryScheduler.tick();
        expect(disconnectSpy).toHaveBeenCalledTimes(1);

        pingSpy.mockRestore();
        disconnectSpy.mockRestore();
    });

    test('liveness (/health/live) vs readiness (/ready & /health) reflect dependency state accurately', async () => {
        const pingSpy = jest.spyOn(db, 'pingDatabase').mockRejectedValue(Object.assign(new Error('ECONNREFUSED'), { code: 'ECONNREFUSED' }));

        const live = await request(app)
            .get('/health/live')
            .set('Cookie', 'hotbando.sid.v2=s%3Afake-session-id');
        expect(live.status).toBe(200);
        expect(live.body.status).toBe('alive');

        const readyDown = await request(app).get('/ready');
        expect(readyDown.status).toBe(503);
        expect(readyDown.body.database).toBe('disconnected');
        expect(readyDown.body.ready).toBe(false);

        const healthDown = await request(app).get('/health');
        expect(healthDown.status).toBe(503);
        expect(healthDown.body.database).toBe('disconnected');

        pingSpy.mockRestore();
    }, 15000);
});
