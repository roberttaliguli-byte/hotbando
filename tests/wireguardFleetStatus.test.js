'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

describe('WireGuard fleet status diagnostics & peer integration', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-wg-fleet-'));
    const peersDir = path.join(tmpDir, 'hotbando-peers');
    const statusFile = path.join(tmpDir, 'status.json');
    const serverPub = Buffer.alloc(32, 7).toString('base64');
    const routerPub = Buffer.alloc(32, 9).toString('base64');

    function writeValidStatus(overrides = {}) {
        fs.writeFileSync(statusFile, JSON.stringify({
            running: true,
            interface: 'wg0',
            interfaceAddress: '10.60.0.1/24',
            serverPublicKey: serverPub,
            listenPort: 51820,
            wgPeers: 0,
            activePeers: 0,
            peerHandshakes: {},
            allowedIps: [],
            applyBlocked: false,
            applyBlockedPeers: [],
            applyError: '',
            updatedAt: Math.floor(Date.now() / 1000),
            ...overrides
        }));
    }

    function loadFresh({ dbExecute } = {}) {
        jest.resetModules();
        process.env.WG_STATUS_FILE = statusFile;
        process.env.WG_PEERS_DIR = peersDir;
        process.env.WG_SERVER_PUBLIC_KEY = serverPub;
        process.env.WG_NETWORK = '10.60.0.0/24';
        process.env.WG_SERVER_IP = '10.60.0.1';
        process.env.WG_PORT = '51820';

        const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
        const mockDb = { execute: jest.fn(dbExecute || (async () => [[], []])) };
        jest.doMock('../config/database', () => mockDb);
        jest.doMock('../utils/logger', () => mockLogger);

        const wireguard = require('../utils/wireguard');
        const monitor = require('../utils/routerStatusMonitor');
        return { wireguard, monitor, mockDb, mockLogger };
    }

    afterAll(() => {
        delete process.env.WG_STATUS_FILE;
        delete process.env.WG_PEERS_DIR;
        delete process.env.WG_SERVER_PUBLIC_KEY;
        delete process.env.WG_NETWORK;
        delete process.env.WG_SERVER_IP;
        delete process.env.WG_PORT;
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    test('reports no registered peers truthfully when host management is healthy and 0 peers exist', async () => {
        writeValidStatus();
        const { wireguard, monitor } = loadFresh({ dbExecute: async () => [[], []] });

        const fleet = await wireguard.getWireGuardPeers();
        expect(fleet).toMatchObject({
            success: true,
            managementAvailable: true,
            hostStatusVerified: true,
            hasRegisteredPeers: false,
            peerCount: 0,
            statusSummary: 'no registered peers',
            peers: []
        });

        const refresh = await monitor.checkStaleRouters();
        expect(refresh).toMatchObject({ updated: 0, skipped: false, peerCount: 0 });
    });

    test('separates database ECONNREFUSED from WireGuard failure instead of logging WireGuard fleet query failed', async () => {
        writeValidStatus();
        const err = new Error('connect ECONNREFUSED 172.19.0.3:3306');
        err.code = 'ECONNREFUSED';
        const { wireguard, monitor, mockLogger } = loadFresh({ dbExecute: async () => { throw err; } });

        const fleet = await wireguard.getWireGuardPeers();
        expect(fleet.success).toBe(false);
        expect(fleet.code).toBe('DB_QUERY_FAILED');
        expect(fleet.dbErrorCode).toBe('ECONNREFUSED');
        expect(fleet.managementAvailable).toBe(true);
        expect(mockLogger.error).not.toHaveBeenCalledWith(expect.stringContaining('WireGuard fleet status query failed'));

        const refresh = await monitor.checkStaleRouters();
        expect(refresh).toMatchObject({ updated: 0, skipped: true, code: 'DB_QUERY_FAILED' });
        expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('database is unavailable'), expect.any(Object));
    });

    test('reports unavailable WireGuard management mechanism with actionable diagnostic code', async () => {
        if (fs.existsSync(statusFile)) fs.unlinkSync(statusFile);
        const { wireguard } = loadFresh({
            dbExecute: async () => [[{
                router_id: 'HB-1',
                router_name: 'Configured Site',
                wireguard_ip: '10.60.0.2',
                wireguard_public_key: routerPub,
                status: 'online',
                last_seen: null,
                wireguard_configured: 1,
                setup_status: 'configured'
            }], []]
        });

        const fleet = await wireguard.getWireGuardPeers();
        expect(fleet.success).toBe(false);
        expect(fleet.managementAvailable).toBe(false);
        expect(fleet.hostStatusVerified).toBe(false);
        expect(fleet.code).toBe('WG_HOST_STATUS_UNAVAILABLE');
        expect(fleet.peers).toHaveLength(1);
        expect(fleet.peers[0].status).toBe('offline');
    });

    test('distinguishes configured peer with no handshake (offline) vs fresh handshake (online)', async () => {
        const peerRow = {
            router_id: 'HB-1',
            router_name: 'Peer 1',
            wireguard_ip: '10.60.0.2',
            wireguard_public_key: routerPub,
            status: 'offline',
            last_seen: null,
            wireguard_configured: 1,
            setup_status: 'configured'
        };
        writeValidStatus({ peerHandshakes: {} });
        let ctx = loadFresh({ dbExecute: async () => [[peerRow], []] });
        let fleet = await ctx.wireguard.getWireGuardPeers();
        expect(fleet.success).toBe(true);
        expect(fleet.hasRegisteredPeers).toBe(true);
        expect(fleet.peers[0].status).toBe('offline');

        writeValidStatus({ peerHandshakes: { [routerPub]: Math.floor(Date.now() / 1000) } });
        ctx = loadFresh({ dbExecute: async () => [[peerRow], []] });
        fleet = await ctx.wireguard.getWireGuardPeers();
        expect(fleet.success).toBe(true);
        expect(fleet.peers[0].status).toBe('online');
    });

    test('valid peer descriptor writes file and recovers safely from a systemd-created .apply directory', () => {
        writeValidStatus();
        const { wireguard } = loadFresh();
        fs.mkdirSync(peersDir, { recursive: true });
        fs.mkdirSync(path.join(peersDir, '.apply'), { recursive: true });

        expect(wireguard.writePeerFile({ routerId: 'HB-1', ip: '10.60.0.2', publicKey: routerPub, presharedKey: '' })).toBe(true);
        expect(fs.existsSync(path.join(peersDir, '10.60.0.2.peer'))).toBe(true);

        expect(wireguard.triggerApply()).toBe(true);
        expect(fs.statSync(path.join(peersDir, '.apply')).isFile()).toBe(true);
    });
});
