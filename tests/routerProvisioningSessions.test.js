jest.mock('../config/database', () => ({ execute: jest.fn(), getConnection: jest.fn() }));
jest.mock('../utils/encryption', () => ({ encrypt: value => `enc:${value}`, decrypt: value => String(value).slice(4) }));

const db = require('../config/database');
const sessions = require('../services/routerProvisioningSessions');

const SESSION_TTL_MINIMUM = 29 * 60 * 1000;

beforeEach(() => {
    db.execute.mockReset();
    db.getConnection.mockReset();
});

function connectionFor(state) {
    return {
        beginTransaction: jest.fn(async () => {}),
        commit: jest.fn(async () => {}),
        rollback: jest.fn(async () => {}),
        release: jest.fn(),
        execute: jest.fn(async (sql) => {
            if (/FROM router_provisioning_sessions\s+WHERE secret_hash = \?/i.test(sql)) {
                expect(sql).toMatch(/state = 'issued'/);
                expect(sql).toMatch(/revoked_at IS NULL/);
                expect(sql).toMatch(/expires_at > NOW\(\)/);
                expect(sql).toMatch(/preparation_verified_at IS NOT NULL/);
                if (state.consumed) return [[], []];
                return [[{
                    session_id: '123e4567-e89b-42d3-a456-426614174000',
                    owner_user_id: 7,
                    target_router_id: null,
                    target_serial_normalized: 'SERIAL123'
                }], []];
            }
            if (/UPDATE router_provisioning_sessions\s+SET state = 'consumed'/i.test(sql)) {
                if (state.consumed) return [{ affectedRows: 0 }, []];
                state.consumed = true;
                return [{ affectedRows: 1 }, []];
            }
            return [{ affectedRows: 1 }, []];
        })
    };
}

describe('owner-issued provisioning session primitives', () => {
    test.each([
        ['default', undefined, 50],
        ['small requested limit', 7, 7],
        ['decimal limit is truncated', 7.9, 7],
        ['large limit is capped', 1000, 100],
        ['negative limit is floored', -4, 1],
        ['invalid limit uses default', 'not-a-number', 50]
    ])('lists sessions with a safe literal LIMIT (%s)', async (_label, limit, expectedLimit) => {
        const rows = [{ session_id: 'metadata-only', state: 'issued' }];
        db.execute.mockResolvedValueOnce([rows, []]);

        const result = await sessions.listSessions({ ownerId: 12, isSuperAdmin: false, limit });

        expect(result).toEqual(rows);
        const [sql, values] = db.execute.mock.calls[0];
        expect(sql).toMatch(new RegExp(`LIMIT ${expectedLimit}\\s*$`));
        expect(sql).not.toMatch(/LIMIT\s+\?/i);
        expect(values).toEqual([0, 12]);
    });

    test('super-admin listing preserves the owner-scope bypass without binding the LIMIT', async () => {
        db.execute.mockResolvedValueOnce([[], []]);

        await sessions.listSessions({ ownerId: 12, isSuperAdmin: true, limit: 25 });

        const [sql, values] = db.execute.mock.calls[0];
        expect(sql).toContain('WHERE (1 = ? OR owner_user_id = ?)');
        expect(sql).toMatch(/LIMIT 25\s*$/);
        expect(values).toEqual([1, 12]);
    });

    test('generates 256-bit independent secrets and persists only their SHA-256 hash', async () => {
        const connection = connectionFor({ consumed: false });
        db.getConnection.mockResolvedValue(connection);
        const result = await sessions.createSession({ ownerId: 7, serialNumber: 'serial-123', modelId: 'RB3011UiAS' });
        expect(result.preparationToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(result.sessionId).toMatch(/^[0-9a-f-]{36}$/i);
        const insert = connection.execute.mock.calls.find(([sql]) => /INSERT INTO router_provisioning_sessions/.test(sql));
        expect(insert).toBeDefined();
        expect(insert[1][4]).toMatch(/^[0-9a-f]{64}$/);
        expect(insert[1][7]).toBe(sessions.hashToken(result.preparationToken));
        expect(insert[1][8]).toBe('RB3011UiAS');
        expect(result.modelId).toBe('RB3011UiAS');
        expect(insert[1][7]).not.toBe(result.preparationToken);
        expect(result.expiresAt.getTime() - result.createdAt.getTime()).toBeGreaterThanOrEqual(SESSION_TTL_MINIMUM);
    });

    test('preparation is verified against the stored target serial and minimum RouterOS version', async () => {
        db.execute
            .mockResolvedValueOnce([{ affectedRows: 1 }, []])
            .mockResolvedValueOnce([[{
                session_id: '123e4567-e89b-42d3-a456-426614174000',
                target_serial_normalized: 'SERIAL123',
                preparation_verified_at: new Date('2026-12-06T00:00:00Z')
            }], []]);
        const result = await sessions.verifyPreparation({
            sessionId: '123e4567-e89b-42d3-a456-426614174000', preparationToken: 'p'.repeat(43),
            serialNumber: 'SERIAL123', identity: 'Shop', model: 'RB5009', firmwareVersion: '7.19.1', routerOsVersion: '7.19.1'
        });
        expect(result.serialNumber).toBe('SERIAL123');
        expect(db.execute.mock.calls[0][0]).toMatch(/^\s*UPDATE router_provisioning_sessions/i);
        expect(db.execute.mock.calls[0][0]).toContain("state = 'issued'");
        expect(db.execute.mock.calls[0][0]).toContain('expires_at > NOW()');
        expect(db.execute.mock.calls[0][0]).toContain('preparation_token_hash = ?');
        expect(db.execute.mock.calls[0][1][6]).toBe(sessions.hashToken('p'.repeat(43)));
    });

    test('preparation allows RouterOS 7.18.2 when explicitly verified for a bound RB3011UiAS session', async () => {
        db.execute
            .mockResolvedValueOnce([{ affectedRows: 1 }, []])
            .mockResolvedValueOnce([[{
                session_id: '123e4567-e89b-42d3-a456-426614174000',
                target_serial_normalized: 'HFE09F8GY7Q',
                preparation_verified_at: new Date('2026-12-19T00:00:00Z')
            }], []]);
        const result = await sessions.verifyPreparation({
            sessionId: '123e4567-e89b-42d3-a456-426614174000', preparationToken: 'p'.repeat(43),
            serialNumber: 'HFE09F8GY7Q', identity: 'MikroTik', model: 'RB3011UiAS',
            firmwareVersion: '7.18.2', routerOsVersion: '7.18.2 (stable)'
        });
        expect(result.serialNumber).toBe('HFE09F8GY7Q');
        expect(db.execute.mock.calls[0][1][9]).toBe('RB3011UiAS');
        expect(db.execute.mock.calls[0][1][10]).toBe(0);
        expect(db.execute.mock.calls[0][1][11]).toBe('RB3011UiAS');
    });

    test('rejects unsupported RouterOS versions and mismatched/expired sessions without recording preparation', async () => {
        await expect(sessions.verifyPreparation({
            sessionId: '123e4567-e89b-42d3-a456-426614174000', preparationToken: 'p'.repeat(43),
            serialNumber: 'SERIAL123', routerOsVersion: '7.18.2'
        })).rejects.toMatchObject({ code: 'HB_ROUTEROS_VERSION_UNSUPPORTED' });
        db.execute.mockResolvedValueOnce([{ affectedRows: 0 }, []]);
        db.execute.mockResolvedValueOnce([[{
            state: 'issued', revoked_at: null, expired: 0, token_matches: 1,
            target_serial_matches: 0, prior_serial_matches: 1
        }], []]);
        await expect(sessions.verifyPreparation({
            sessionId: '123e4567-e89b-42d3-a456-426614174000', preparationToken: 'p'.repeat(43),
            serialNumber: 'WRONG-SERIAL', routerOsVersion: '7.19.1'
        })).rejects.toMatchObject({
            message: expect.stringMatching(/invalid, expired, revoked, or already used/),
            code: 'HB_PREPARATION_SERIAL_MISMATCH',
            diagnosticDetails: expect.objectContaining({ targetSerialMatches: false, tokenMatches: true })
        });
        expect(db.execute).toHaveBeenCalledTimes(2);
    });

    test.each([
        ['wrong token', { state: 'issued', revoked_at: null, expired: 0, token_matches: 0, target_serial_matches: 1, prior_serial_matches: 1 }, 'HB_PREPARATION_TOKEN_MISMATCH'],
        ['wrong serial', { state: 'issued', revoked_at: null, expired: 0, token_matches: 1, target_serial_matches: 0, prior_serial_matches: 1 }, 'HB_PREPARATION_SERIAL_MISMATCH'],
        ['revoked session', { state: 'issued', revoked_at: new Date(), expired: 0, token_matches: 1, target_serial_matches: 1, prior_serial_matches: 1 }, 'HB_PREPARATION_SESSION_REVOKED'],
        ['expired session', { state: 'issued', revoked_at: null, expired: 1, token_matches: 1, target_serial_matches: 1, prior_serial_matches: 1 }, 'HB_PREPARATION_SESSION_EXPIRED'],
        ['consumed session', { state: 'consumed', revoked_at: null, expired: 0, token_matches: 1, target_serial_matches: 1, prior_serial_matches: 1 }, 'HB_PREPARATION_SESSION_NOT_ACTIVE'],
        ['changed serial after prior verification', { state: 'issued', revoked_at: null, expired: 0, token_matches: 1, target_serial_matches: 1, prior_serial_matches: 0 }, 'HB_PREPARATION_SERIAL_CHANGED']
    ])('%s is rejected with a safe diagnostic classification', async (_label, diagnosticRow, code) => {
        db.execute.mockResolvedValueOnce([{ affectedRows: 0 }, []]).mockResolvedValueOnce([[diagnosticRow], []]);
        await expect(sessions.verifyPreparation({
            sessionId: '123e4567-e89b-42d3-a456-426614174000', preparationToken: 'p'.repeat(43),
            serialNumber: 'SERIAL123', routerOsVersion: '7.19.1'
        })).rejects.toMatchObject({ code, diagnosticDetails: expect.any(Object) });
    });

    test('reported board-name must match the model bound to the enrollment session', async () => {
        db.execute.mockResolvedValueOnce([{ affectedRows: 0 }, []]).mockResolvedValueOnce([[
            {
                state: 'issued', revoked_at: null, expired: 0, token_matches: 1,
                target_serial_matches: 1, prior_serial_matches: 1, model_matches: 0
            }
        ], []]);
        await expect(sessions.verifyPreparation({
            sessionId: '123e4567-e89b-42d3-a456-426614174000', preparationToken: 'p'.repeat(43),
            serialNumber: 'SERIAL123', model: 'RB5009UGS+IN', routerOsVersion: '7.19.1'
        })).rejects.toMatchObject({ code: 'HB_PREPARATION_MODEL_MISMATCH' });
        expect(db.execute.mock.calls[0][1]).toContain('RB5009UGS+IN');
    });

    test('missing session and malformed token are rejected without claiming verification', async () => {
        db.execute.mockResolvedValueOnce([{ affectedRows: 0 }, []]).mockResolvedValueOnce([[], []]);
        await expect(sessions.verifyPreparation({
            sessionId: '123e4567-e89b-42d3-a456-426614174000', preparationToken: 'p'.repeat(43),
            serialNumber: 'SERIAL123', routerOsVersion: '7.19.1'
        })).rejects.toMatchObject({ code: 'HB_PREPARATION_SESSION_NOT_FOUND' });
        await expect(sessions.verifyPreparation({
            sessionId: 'invalid', preparationToken: 'short', serialNumber: 'SERIAL123', routerOsVersion: '7.19.1'
        })).rejects.toThrow(/invalid, expired, revoked, or already used/);
    });

    test('only one of two concurrent consumers succeeds; replay is rejected', async () => {
        const state = { consumed: false };
        db.getConnection.mockImplementation(async () => connectionFor(state));
        const work = jest.fn(async () => ({ router: { router_id: 'HB-SERIAL123', setup_status: 'pending' }, created: false }));
        const request = { secret: 'x'.repeat(43), serialNumber: 'SERIAL123', sessionId: '123e4567-e89b-42d3-a456-426614174000' };
        const results = await Promise.allSettled([
            sessions.withConsumedSession(request, work),
            sessions.withConsumedSession(request, work)
        ]);
        expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
        expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
        expect(work).toHaveBeenCalledTimes(1);
    });
});
