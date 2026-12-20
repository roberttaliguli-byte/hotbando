'use strict';

// Regression: mysql2 must serialize JS Dates in the same offset that SQL
// NOW() uses on every pooled connection. Otherwise a freshly issued enrollment
// session is written in UTC wall time but compared against an +03:00 NOW(),
// which makes it look expired immediately.

const mockCreatePool = jest.fn(() => ({
    on: jest.fn(),
    promise: jest.fn(() => ({
        execute: jest.fn(async () => [[], []]),
        query: jest.fn(async () => [[], []]),
        end: jest.fn(async () => {})
    }))
}));

jest.mock('mysql2', () => ({ createPool: (...args) => mockCreatePool(...args) }));
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));

const db = require('../config/database');

// jest.config.js clears mock call history before each test, so capture the
// options and the connection hook at module-load time.
const poolOptionsAtLoad = mockCreatePool.mock.calls[0][0];
const poolAtLoad = mockCreatePool.mock.results[0].value;
const connectionHandler = poolAtLoad.on.mock.calls.find(([event]) => event === 'connection')?.[1];

describe('database clock alignment', () => {
    test('JS dates and SQL NOW() use the same MySQL session offset', () => {
        expect(poolOptionsAtLoad.timezone).toBe(db.sessionTimeZone);
        expect(poolOptionsAtLoad.timezone).toBe('+03:00');
        expect(connectionHandler).toEqual(expect.any(Function));

        const connection = { query: jest.fn() };
        connectionHandler(connection);
        expect(connection.query).toHaveBeenCalledWith('SET time_zone = ?', ['+03:00'], expect.any(Function));
    });
});
