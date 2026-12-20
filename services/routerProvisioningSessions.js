const crypto = require('crypto');
const db = require('../config/database');
const { normalizeSerial } = require('../utils/routerIdentity');
const models = require('../utils/routerModels');
const logger = require('../utils/logger');
const { encrypt, decrypt } = require('../utils/encryption');

// RouterOS enrollment is a manual, multi-step operation: CA trust setup, NTP
// sync (up to 180s) and terminal paste can take several minutes. 30 minutes
// leaves room for a full retry without leaving a long-lived enrollment secret.
const SESSION_TTL_MS = 30 * 60 * 1000;
const GENERIC_INVALID_SESSION = 'Provisioning credential is invalid, expired, revoked, or already used';

function hashToken(value) {
    return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function validOwnerId(value) {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError('Authenticated owner is required');
    return id;
}

function validateTargetSerial(serial) {
    const normalized = normalizeSerial(serial);
    if (!normalized) throw new TypeError('A target router serial number is required');
    return normalized;
}

async function createSession({ ownerId, serialNumber, routerId = null, requestId = null, modelId = null }) {
    const owner = validOwnerId(ownerId);
    const serial = validateTargetSerial(serialNumber);
    const model = models.resolveModel(modelId);
    const sessionId = crypto.randomUUID();
    const secret = crypto.randomBytes(32).toString('base64url');
    const preparationToken = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    let connection;
    let operation = 'acquire_database_connection';
    try {
        connection = await db.getConnection();
        operation = 'begin_transaction';
        await connection.beginTransaction();
        let targetRouterId = routerId;
        if (routerId) {
            operation = 'lookup_target_router';
            const [matches] = await connection.execute(
                'SELECT router_id, serial_number, setup_status FROM mikrotiks WHERE router_id = ? FOR UPDATE', [routerId]
            );
            if (!matches[0] || normalizeSerial(matches[0].serial_number) !== serial) {
                throw new Error(GENERIC_INVALID_SESSION);
            }
            if (!['pending', 'failed'].includes(matches[0].setup_status)) {
                throw new Error('This router already has an active enrollment; use credential rotation instead');
            }
            operation = 'lookup_router_credentials';
            const [credentialRows] = await connection.execute(
                'SELECT revoked_at FROM router_credentials WHERE router_id = ? FOR UPDATE', [routerId]
            );
            if (credentialRows[0] && !credentialRows[0].revoked_at) {
                throw new Error('This router already has active credentials; use credential rotation instead');
            }
        } else {
            operation = 'lookup_router_by_serial';
            const [matches] = await connection.execute(
                `SELECT m.router_id, m.serial_number, m.setup_status, c.router_id AS credential_router_id, c.revoked_at
                 FROM mikrotiks m LEFT JOIN router_credentials c ON c.router_id = m.router_id
                 WHERE UPPER(REGEXP_REPLACE(m.serial_number, '[^A-Za-z0-9_-]', '')) = ?
                 LIMIT 2 FOR UPDATE`, [serial]
            );
            if (matches.length > 1) throw new Error('Router serial identity is ambiguous; resolve the duplicate records before enrollment');
            if (matches[0]) {
                if (!['pending', 'failed'].includes(matches[0].setup_status) || (matches[0].credential_router_id && !matches[0].revoked_at)) {
                    throw new Error('This router is already enrolled; use credential rotation instead');
                }
                targetRouterId = matches[0].router_id;
            }
        }
        operation = 'expire_prior_sessions';
        await connection.execute(
            `UPDATE router_provisioning_sessions
             SET state = CASE WHEN expires_at <= NOW() THEN 'expired' ELSE 'revoked' END,
                 revoked_at = CASE WHEN expires_at <= NOW() THEN revoked_at ELSE NOW() END
             WHERE target_serial_normalized = ? AND state = 'issued'`, [serial]
        );
        operation = 'insert_provisioning_session';
        await connection.execute(
            `INSERT INTO router_provisioning_sessions
             (session_id, owner_user_id, target_router_id, target_serial_normalized, secret_hash, secret_encrypted, preparation_token_encrypted,
              preparation_token_hash, target_model, state, expires_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'issued', ?)`,
            [sessionId, owner, targetRouterId, serial, hashToken(secret), encrypt(secret), encrypt(preparationToken), hashToken(preparationToken), model.id, expiresAt]
        );
        operation = 'commit_transaction';
        await connection.commit();
        return { sessionId, preparationToken, serialNumber: serial, routerId: targetRouterId, modelId: model.id, createdAt: new Date(), expiresAt };
    } catch (error) {
        error.operation = error.operation || operation;
        logger.error('Router enrollment session service failed', {
            requestId,
            operation,
            message: error.message,
            code: error.code,
            errno: error.errno || null,
            stack: error.stack
        });
        if (connection) {
            try { await connection.rollback(); } catch (rollbackError) {
                logger.error('Router enrollment transaction rollback failed', {
                    requestId, operation: 'rollback_transaction', message: rollbackError.message,
                    code: rollbackError.code, stack: rollbackError.stack
                });
            }
        }
        if (error.code === 'ER_DUP_ENTRY' || error.errno === 1062 || error.code === '23505') {
            throw new Error('An enrollment for this router was generated concurrently; refresh and try again');
        }
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

async function withConsumedSession({ secret, serialNumber, routerId = null, sessionId, model = null }, work) {
    const serial = validateTargetSerial(serialNumber);
    if (typeof secret !== 'string' || secret.length < 40 || secret.length > 128 || !/^[0-9a-f-]{36}$/i.test(String(sessionId || ''))) {
        throw new Error(GENERIC_INVALID_SESSION);
    }
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [rows] = await connection.execute(
            `SELECT session_id, owner_user_id, target_router_id, target_serial_normalized, target_model
             FROM router_provisioning_sessions
             WHERE secret_hash = ? AND session_id = ? AND target_serial_normalized = ? AND state = 'issued'
               AND revoked_at IS NULL AND expires_at > NOW() AND preparation_verified_at IS NOT NULL
               AND (target_router_id IS NULL OR target_router_id = ?)
             FOR UPDATE`,
            [hashToken(secret), sessionId, serial, routerId]
        );
        const session = rows[0];
        if (!session) throw new Error(GENERIC_INVALID_SESSION);
        if (session.target_model) {
            const matches = typeof models.matchesSelectedModel === 'function'
                ? models.matchesSelectedModel(session.target_model, model)
                : (() => {
                    try {
                        return models.resolveModel(session.target_model).id === models.resolveModel(model).id;
                    } catch (_) {
                        return false;
                    }
                })();
            if (!matches) throw new Error(GENERIC_INVALID_SESSION);
        }
        const [consumeResult] = await connection.execute(
            `UPDATE router_provisioning_sessions
             SET state = 'consumed', consumed_at = NOW()
             WHERE session_id = ? AND state = 'issued'`,
            [session.session_id]
        );
        if (Number(consumeResult?.affectedRows ?? consumeResult?.rowCount ?? 0) !== 1) {
            throw new Error(GENERIC_INVALID_SESSION);
        }
        const result = await work({ connection, session });
        if (!result?.router?.router_id || result.router.setup_status !== 'pending') {
            throw new Error('Router registration did not finish in pending state');
        }
        await connection.execute(
            'UPDATE router_provisioning_sessions SET router_id = ?, registration_received_at = NOW(), registration_verified_at = NOW() WHERE session_id = ?',
            [result.router.router_id, session.session_id]
        );
        await connection.commit();
        logger.info(result.created ? 'Router enrollment created router record' : 'Router enrollment reused router record', {
            sessionId: session.session_id, routerId: result.router.router_id, routerSerial: serial
        });
        logger.info('Router enrollment credential consumed exactly once', {
            sessionId: session.session_id, routerId: result.router.router_id, routerSerial: serial
        });
        return result;
    } catch (error) {
        try { await connection.rollback(); } catch (rollbackError) {
            logger.error('Router enrollment transaction rollback failed', {
                operation: 'rollback_registration_transaction',
                message: rollbackError.message,
                code: rollbackError.code,
                stack: rollbackError.stack
            });
        }
        throw error;
    } finally {
        connection.release();
    }
}

async function verifyPreparation({ sessionId, preparationToken, serialNumber, identity, model, firmwareVersion, routerOsVersion }) {
    if (!/^[0-9a-f-]{36}$/i.test(String(sessionId || '')) || typeof preparationToken !== 'string' || preparationToken.length < 32) {
        throw new Error(GENERIC_INVALID_SESSION);
    }
    const serial = validateTargetSerial(serialNumber);
    const version = String(routerOsVersion || '').trim();
    const versionMatch = version.match(/^(\d+)\.(\d+)/);
    const safeValue = (value, max) => String(value || '').trim().slice(0, max) || null;
    const reportedModel = safeValue(model, 64);
    const major = versionMatch ? Number(versionMatch[1]) : 0;
    const minor = versionMatch ? Number(versionMatch[2]) : 0;
    const meetsDefault719 = !!versionMatch && (major > 7 || (major === 7 && minor >= 19));
    let resolvedReportedModel = null;
    if (reportedModel) {
        try { resolvedReportedModel = models.resolveModel(reportedModel); } catch (_) { resolvedReportedModel = null; }
    }
    const meetsBoundModelMin = !!resolvedReportedModel && models.hasRequiredRouterOsVersion(version, resolvedReportedModel);
    if (!meetsDefault719 && !meetsBoundModelMin) {
        const error = new Error('RouterOS 7.19 or newer is required for certificate-verified enrollment');
        error.code = 'HB_ROUTEROS_VERSION_UNSUPPORTED';
        throw error;
    }
    const tokenHash = hashToken(preparationToken);
    const allowsFlexibleWireless = reportedModel && reportedModel.toLowerCase() !== 'rb3011uias' ? 1 : 0;
    const [updateResult] = await db.execute(
        `UPDATE router_provisioning_sessions
         SET preparation_verified_at = COALESCE(preparation_verified_at, NOW()),
             preparation_serial_normalized = COALESCE(preparation_serial_normalized, ?),
             preparation_identity = COALESCE(preparation_identity, ?), preparation_model = COALESCE(preparation_model, ?),
             preparation_firmware_version = COALESCE(preparation_firmware_version, ?),
             preparation_routeros_version = COALESCE(preparation_routeros_version, ?)
         WHERE session_id = ? AND preparation_token_hash = ? AND target_serial_normalized = ?
           AND state = 'issued' AND revoked_at IS NULL AND expires_at > NOW()
           AND (preparation_verified_at IS NULL OR preparation_serial_normalized = ?)
           AND (target_model IS NULL OR LOWER(target_model) = LOWER(?) OR target_model = 'MIKROTIK-WIRELESS')
           AND (? = 1 OR (target_model IS NOT NULL AND LOWER(target_model) = LOWER(?)))
           AND (target_model <> 'MIKROTIK-WIRELESS' OR ? = 1)`,
        [serial, safeValue(identity, 255), safeValue(model, 255), safeValue(firmwareVersion, 100),
            version.slice(0, 100), sessionId, tokenHash, serial, serial, reportedModel,
            meetsDefault719 ? 1 : 0, reportedModel || '', allowsFlexibleWireless]
    );
    if (Number(updateResult?.affectedRows ?? updateResult?.rowCount ?? 0) === 0) {
        const [diagnosticRows] = await db.execute(
            `SELECT state, revoked_at,
                    (expires_at <= NOW()) AS expired,
                    (preparation_token_hash = ?) AS token_matches,
                    (target_serial_normalized = ?) AS target_serial_matches,
                    (preparation_verified_at IS NULL OR preparation_serial_normalized = ?) AS prior_serial_matches,
                    (target_model IS NULL OR LOWER(target_model) = LOWER(?) OR (target_model = 'MIKROTIK-WIRELESS' AND ? = 1)) AS model_matches,
                    (? = 1 OR (target_model IS NOT NULL AND LOWER(target_model) = LOWER(?))) AS version_allowed
             FROM router_provisioning_sessions WHERE session_id = ?`,
            [tokenHash, serial, serial, reportedModel, allowsFlexibleWireless, meetsDefault719 ? 1 : 0, reportedModel || '', sessionId]
        );
        const row = diagnosticRows?.[0];
        const details = {
            sessionId,
            sessionFound: !!row,
            tokenMatches: row ? Boolean(row.token_matches) : false,
            targetSerialMatches: row ? Boolean(row.target_serial_matches) : false,
            modelMatches: row ? (row.model_matches === undefined ? true : Boolean(row.model_matches)) : false,
            versionAllowed: row ? (row.version_allowed === undefined ? true : Boolean(row.version_allowed)) : false,
            sessionState: row?.state || null,
            revoked: !!row?.revoked_at,
            expired: Boolean(row?.expired),
            priorSerialMatches: row ? Boolean(row.prior_serial_matches) : false
        };
        let code = 'HB_PREPARATION_STATE_CONFLICT';
        if (!row) code = 'HB_PREPARATION_SESSION_NOT_FOUND';
        else if (!details.tokenMatches) code = 'HB_PREPARATION_TOKEN_MISMATCH';
        else if (!details.targetSerialMatches) code = 'HB_PREPARATION_SERIAL_MISMATCH';
        else if (!details.modelMatches) code = 'HB_PREPARATION_MODEL_MISMATCH';
        else if (!details.versionAllowed) code = 'HB_ROUTEROS_VERSION_UNSUPPORTED';
        else if (details.revoked) code = 'HB_PREPARATION_SESSION_REVOKED';
        else if (row.state !== 'issued') code = 'HB_PREPARATION_SESSION_NOT_ACTIVE';
        else if (details.expired) code = 'HB_PREPARATION_SESSION_EXPIRED';
        else if (!details.priorSerialMatches) code = 'HB_PREPARATION_SERIAL_CHANGED';
        const error = new Error(code === 'HB_ROUTEROS_VERSION_UNSUPPORTED'
            ? 'RouterOS 7.19 or newer is required for certificate-verified enrollment'
            : GENERIC_INVALID_SESSION);
        error.code = code;
        error.diagnosticDetails = details;
        throw error;
    }
    const [updated] = await db.execute(
        'SELECT session_id, target_serial_normalized, preparation_verified_at FROM router_provisioning_sessions WHERE session_id = ?',
        [sessionId]
    );
    logger.info('Router preparation verified', {
        sessionId, routerSerial: serial, routerOsVersion: version.slice(0, 100)
    });
    return { sessionId, serialNumber: serial, verifiedAt: updated[0]?.preparation_verified_at || new Date() };
}

async function getPreparationCredential({ sessionId, ownerId, isSuperAdmin = false }) {
    const owner = validOwnerId(ownerId);
    const [rows] = await db.execute(
        `SELECT session_id, preparation_token_encrypted, preparation_verified_at, target_serial_normalized, target_model, state, expires_at
         FROM router_provisioning_sessions WHERE session_id = ? AND (1 = ? OR owner_user_id = ?)
           AND state = 'issued' AND expires_at > NOW() AND revoked_at IS NULL`,
        [sessionId, isSuperAdmin ? 1 : 0, owner]
    );
    const session = rows[0];
    if (!session?.preparation_token_encrypted) throw new Error(GENERIC_INVALID_SESSION);
    return {
        sessionId: session.session_id, serialNumber: session.target_serial_normalized,
        modelId: session.target_model || null,
        preparationToken: decrypt(session.preparation_token_encrypted),
        preparationVerified: !!session.preparation_verified_at
    };
}

async function getRegistrationCredential({ sessionId, ownerId, isSuperAdmin = false }) {
    const owner = validOwnerId(ownerId);
    const [rows] = await db.execute(
        `SELECT session_id, owner_user_id, target_serial_normalized, target_model, secret_encrypted,
                preparation_verified_at, state, expires_at
         FROM router_provisioning_sessions
         WHERE session_id = ? AND (1 = ? OR owner_user_id = ?)
           AND state = 'issued' AND expires_at > NOW() AND revoked_at IS NULL
           AND preparation_verified_at IS NOT NULL`,
        [sessionId, isSuperAdmin ? 1 : 0, owner]
    );
    const session = rows[0];
    if (!session?.secret_encrypted) throw new Error(GENERIC_INVALID_SESSION);
    return {
        sessionId: session.session_id,
        serialNumber: session.target_serial_normalized,
        modelId: session.target_model || null,
        registrationSecret: decrypt(session.secret_encrypted)
    };
}

async function getRegistrationVerification({ sessionId, ownerId, isSuperAdmin = false }) {
    const owner = validOwnerId(ownerId);
    const [rows] = await db.execute(
        `SELECT s.session_id, s.target_serial_normalized, s.target_model, s.state, s.created_at, s.expires_at,
                s.preparation_verified_at, s.registration_received_at, s.registration_verified_at, s.consumed_at, s.router_id,
                m.router_name, m.serial_number, m.model, m.firmware_version, m.setup_status,
                m.status AS router_status, m.last_seen, m.last_heartbeat_at, m.wireguard_ip
         FROM router_provisioning_sessions s
         LEFT JOIN mikrotiks m ON m.router_id = s.router_id
         WHERE s.session_id = ? AND (1 = ? OR s.owner_user_id = ?)`,
        [sessionId, isSuperAdmin ? 1 : 0, owner]
    );
    const row = rows[0];
    if (!row) throw new Error('Enrollment session not found');
    const serialMatches = !!row.serial_number && normalizeSerial(row.serial_number) === row.target_serial_normalized;
    const registrationVerified = row.state === 'consumed' && !!row.consumed_at && !!row.registration_verified_at &&
        !!row.router_id && serialMatches;
    return { ...row, registration_verified: registrationVerified };
}

async function markSessionFailed(sessionId) {
    await db.execute(
        `UPDATE router_provisioning_sessions SET state = 'failed', failed_at = NOW()
         WHERE session_id = ? AND state = 'consumed'`, [sessionId]
    );
}

async function listSessions({ ownerId, isSuperAdmin = false, limit = 50 }) {
    const owner = validOwnerId(ownerId);
    const requestedLimit = Number(limit);
    const max = Math.max(1, Math.min(Number.isFinite(requestedLimit) && requestedLimit !== 0
        ? Math.trunc(requestedLimit)
        : 50, 100));
    const [rows] = await db.execute(
        `SELECT session_id, owner_user_id, target_router_id, target_serial_normalized, target_model,
                CASE WHEN state = 'issued' AND expires_at <= NOW() THEN 'expired' ELSE state END AS state,
                created_at, expires_at, consumed_at, revoked_at, failed_at, router_id,
                preparation_verified_at, preparation_identity, preparation_model, preparation_routeros_version, registration_received_at, registration_verified_at
         FROM router_provisioning_sessions
         WHERE (1 = ? OR owner_user_id = ?)
         ORDER BY created_at DESC LIMIT ${max}`, [isSuperAdmin ? 1 : 0, owner]
    );
    return rows;
}

async function revokeSession({ sessionId, ownerId, isSuperAdmin = false }) {
    const owner = validOwnerId(ownerId);
    const [result] = await db.execute(
        `UPDATE router_provisioning_sessions SET state = 'revoked', revoked_at = NOW()
         WHERE session_id = ? AND state = 'issued' AND (1 = ? OR owner_user_id = ?)`,
        [sessionId, isSuperAdmin ? 1 : 0, owner]
    );
    return Number(result?.affectedRows ?? result?.rowCount ?? 0) > 0;
}

module.exports = {
    createSession,
    withConsumedSession,
    verifyPreparation,
    getRegistrationCredential,
    getPreparationCredential,
    getRegistrationVerification,
    markSessionFailed,
    listSessions,
    revokeSession,
    hashToken,
    validateTargetSerial,
    GENERIC_INVALID_SESSION,
    SESSION_TTL_MS
};
