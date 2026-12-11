const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('../config/database', () => ({
    execute: jest.fn(async () => [[{
        router_id: 'HB-1',
        router_name: 'Test router',
        wireguard_ip: '10.60.0.2',
        wireguard_public_key: Buffer.alloc(32, 9).toString('base64'),
        status: 'online',
        last_seen: '2026-12-11 08:00:00',
        wireguard_configured: 1,
        setup_status: 'configured'
    }], []])
}));
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-wg-handshake-'));
const statusFile = path.join(dir, 'status.json');
const publicKey = Buffer.alloc(32, 7).toString('base64');
const routerKey = Buffer.alloc(32, 9).toString('base64');
process.env.WG_STATUS_FILE = statusFile;
process.env.WG_SERVER_PUBLIC_KEY = publicKey;
process.env.WG_NETWORK = '10.60.0.0/24';
process.env.WG_SERVER_IP = '10.60.0.1';
process.env.WG_PORT = '51820';

const wireguard = require('../utils/wireguard');

function writeStatus(overrides = {}) {
    fs.writeFileSync(statusFile, JSON.stringify({
        running: true,
        interface: 'wg0',
        interfaceAddress: '10.60.0.1/24',
        serverPublicKey: publicKey,
        listenPort: 51820,
        activePeers: 1,
        peerHandshakes: {},
        applyBlocked: false,
        updatedAt: Math.floor(Date.now() / 1000),
        ...overrides
    }));
}

afterAll(() => {
    delete process.env.WG_STATUS_FILE;
    delete process.env.WG_SERVER_PUBLIC_KEY;
    delete process.env.WG_NETWORK;
    delete process.env.WG_SERVER_IP;
    delete process.env.WG_PORT;
    fs.rmSync(dir, { recursive: true, force: true });
});

describe('WireGuard fleet online state', () => {
    test('heartbeat/active-peer count without a per-router handshake remains offline', async () => {
        writeStatus({ activePeers: 1, peerHandshakes: {} });
        const result = await wireguard.getWireGuardPeers();
        expect(result.peers[0].status).toBe('offline');
    });

    test('a fresh handshake for this router public key marks it online', async () => {
        writeStatus({ peerHandshakes: { [routerKey]: Math.floor(Date.now() / 1000) } });
        const result = await wireguard.getWireGuardPeers();
        expect(result.peers[0].status).toBe('online');
    });

    test('a stale handshake remains offline', async () => {
        writeStatus({ peerHandshakes: { [routerKey]: Math.floor(Date.now() / 1000) - 181 } });
        const result = await wireguard.getWireGuardPeers();
        expect(result.peers[0].status).toBe('offline');
    });

    test('a future handshake timestamp is invalid and remains offline', async () => {
        writeStatus({ peerHandshakes: { [routerKey]: Math.floor(Date.now() / 1000) + 60 } });
        const result = await wireguard.getWireGuardPeers();
        expect(result.peers[0].status).toBe('offline');
    });

    test('missing, malformed or stale host status fails closed to offline', async () => {
        fs.writeFileSync(statusFile, '{bad json');
        expect((await wireguard.getWireGuardPeers()).peers[0].status).toBe('offline');
        fs.writeFileSync(statusFile, JSON.stringify({ running: true, peerHandshakes: { [routerKey]: Date.now() / 1000 } }));
        expect((await wireguard.getWireGuardPeers()).peers[0].status).toBe('offline');
        writeStatus({ updatedAt: Math.floor(Date.now() / 1000) - 181, peerHandshakes: { [routerKey]: Math.floor(Date.now() / 1000) } });
        expect((await wireguard.getWireGuardPeers()).peers[0].status).toBe('offline');
    });

    test('a handshake on a foreign host identity remains offline', async () => {
        writeStatus({
            serverPublicKey: Buffer.alloc(32, 8).toString('base64'),
            peerHandshakes: { [routerKey]: Math.floor(Date.now() / 1000) }
        });
        const result = await wireguard.getWireGuardPeers();
        expect(result.peers[0].status).toBe('offline');
    });
});
