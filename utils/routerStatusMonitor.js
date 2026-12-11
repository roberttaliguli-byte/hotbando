const db = require('../config/database');
const logger = require('./logger');
const wireguardService = require('./wireguard');

// The status JSON maps a handshake epoch to the exact public key. Heartbeat
// data is deliberately not used to mark routers online.
const STATUS_POLL_INTERVAL_MS = 30 * 1000;
let monitorTimer = null;
let inFlightPromise = null;

async function runStaleRouterCheck() {
    try {
        const peerStatus = await wireguardService.getWireGuardPeers();
        if (!peerStatus?.success || !Array.isArray(peerStatus.peers)) {
            if (peerStatus?.code === 'DB_QUERY_FAILED' || peerStatus?.code === 'ECONNREFUSED') {
                logger.warn('Router status refresh deferred: database is unavailable', {
                    code: peerStatus.code,
                    dbErrorCode: peerStatus.dbErrorCode || null
                });
            } else {
                logger.warn('Router status refresh skipped: verified WireGuard peer status is unavailable', {
                    code: peerStatus?.code || 'WG_HOST_STATUS_UNAVAILABLE'
                });
            }
            return {
                updated: 0,
                skipped: true,
                ...(peerStatus?.code ? { code: peerStatus.code } : {})
            };
        }
        if (peerStatus.peers.length === 0) {
            return { updated: 0, skipped: false, peerCount: 0, statusSummary: peerStatus.statusSummary || 'no registered peers' };
        }

        const [rows] = await db.execute(`
            SELECT router_id, status
            FROM mikrotiks
            WHERE setup_status = 'configured'
              AND status IN ('online', 'offline')
        `);
        const statusByRouter = new Map(peerStatus.peers.map(peer => [String(peer.routerId), peer.status]));
        let updated = 0;
        for (const row of rows) {
            // Missing/invalid/stale handshake evidence fails closed to offline.
            const status = statusByRouter.get(String(row.router_id)) === 'online' ? 'online' : 'offline';
            if (row.status === status) continue;
            const [result] = await db.execute(`
                UPDATE mikrotiks SET status = ?
                WHERE router_id = ? AND setup_status = 'configured'
                  AND status IN ('online', 'offline')
            `, [status, row.router_id]);
            updated += Number(result?.affectedRows || 0);
        }
        return { updated, skipped: false };
    } catch (error) {
        logger.error('Router status refresh failed', { code: error.code || 'ROUTER_STATUS_REFRESH_FAILED' });
        return { updated: 0, skipped: true };
    }
}

async function checkStaleRouters() {
    if (inFlightPromise) return inFlightPromise;
    inFlightPromise = runStaleRouterCheck().finally(() => {
        inFlightPromise = null;
    });
    return inFlightPromise;
}

function startStaleRouterMonitor(intervalMs = STATUS_POLL_INTERVAL_MS) {
    if (monitorTimer) return monitorTimer;
    monitorTimer = setInterval(checkStaleRouters, intervalMs);
    if (typeof monitorTimer.unref === 'function') monitorTimer.unref();
    checkStaleRouters();
    return monitorTimer;
}

async function stopStaleRouterMonitor(timeoutMs = 2000) {
    if (monitorTimer) {
        clearInterval(monitorTimer);
        monitorTimer = null;
    }
    if (inFlightPromise) {
        let timer = null;
        await Promise.race([
            inFlightPromise.catch(() => {}),
            new Promise((resolve) => {
                timer = setTimeout(resolve, timeoutMs);
                if (typeof timer.unref === 'function') timer.unref();
            })
        ]);
        if (timer) clearTimeout(timer);
    }
}

module.exports = {
    checkStaleRouters,
    startStaleRouterMonitor,
    stopStaleRouterMonitor,
    STATUS_POLL_INTERVAL_MS
};
