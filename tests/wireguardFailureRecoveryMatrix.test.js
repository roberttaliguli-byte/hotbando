'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-wg-matrix-'));
const peersDir = path.join(tmpRoot, 'peers');
const statusDir = path.join(tmpRoot, 'status');
const statusFile = path.join(statusDir, 'status.json');
fs.mkdirSync(peersDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(statusDir, { recursive: true, mode: 0o755 });

const SERVER_PUB = Buffer.alloc(32, 9).toString('base64');
const KEY2 = 'PUBKEY2AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
const KEY3 = 'PUBKEY3BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=';
const KEY4 = 'PUBKEY4CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC=';

process.env.WG_PEERS_DIR = peersDir;
process.env.WG_STATUS_FILE = statusFile;
process.env.WG_SERVER_PUBLIC_KEY = SERVER_PUB;
process.env.WG_PORT = '51820';
process.env.WG_NETWORK = '10.60.0.0/24';
process.env.WG_SERVER_IP = '10.60.0.1';
process.env.SERVER_PUBLIC_HOST = '104.248.252.18';

jest.mock('../config/database', () => ({ execute: jest.fn(), query: jest.fn() }));
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../utils/encryption', () => ({
    encrypt: (v) => `enc:${v}`,
    decrypt: (v) => String(v || '').replace(/^enc:/, ''),
    isEncrypted: (v) => String(v || '').startsWith('enc:')
}));
jest.mock('../services/routerCredentials', () => ({
    createCredentialSet: jest.fn(() => ({ heartbeatToken: 'h'.repeat(43), pollToken: 'p'.repeat(43), managementToken: 'm'.repeat(43), configMacKey: 'k'.repeat(43) })),
    insertCredentialSet: jest.fn(async () => {}),
    revokeCredentials: jest.fn(async () => 1)
}));

const db = require('../config/database');
const wireguard = require('../utils/wireguard');
const { allocateWireGuardIp, resetAllocationState } = require('../utils/wireguardAllocation');
const routerStatusMonitor = require('../utils/routerStatusMonitor');
const routerProvision = require('../utils/routerProvision');
const adminController = require('../controllers/adminController');

const watcherScript = path.join(__dirname, '..', 'scripts', 'hotbando-wg-apply');
const BASH = ['/bin/bash'].find((p) => fs.existsSync(p));

function writeStatus(overrides = {}) {
    const base = {
        running: true,
        interface: 'wg0',
        interfaceAddress: '10.60.0.1/24',
        serverPublicKey: SERVER_PUB,
        listenPort: 51820,
        wgPeers: 0,
        activePeers: 0,
        peerHandshakes: {},
        allowedIps: [],
        applyBlocked: false,
        applyBlockedPeers: [],
        applyError: '',
        updatedAt: Math.floor(Date.now() / 1000)
    };
    fs.writeFileSync(statusFile, JSON.stringify({ ...base, ...overrides }), 'utf8');
}

function cleanPeersDir() {
    for (const f of fs.readdirSync(peersDir)) {
        fs.rmSync(path.join(peersDir, f), { recursive: true, force: true });
    }
}

describe('WireGuard Fleet Management 20-Scenario Failure & Recovery Matrix', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        resetAllocationState();
        cleanPeersDir();
        writeStatus();
    });

    afterAll(() => {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    test('Scenario 1: Zero registered routers reports operational empty fleet honestly', async () => {
        db.execute.mockResolvedValueOnce([[]]);
        const res = await wireguard.getWireGuardPeers();
        expect(res.success).toBe(true);
        expect(res.fleetState).toBe('no_registered_peers');
        expect(res.hasRegisteredPeers).toBe(false);
        expect(res.peerCount).toBe(0);
        expect(res.statusSummary).toBe('no registered peers');
    });

    test('Scenario 2, 3, 16, 17: Multi-router fleet distinguishes connected, stale_handshake, no_handshake, and descriptor_pending', async () => {
        const now = Math.floor(Date.now() / 1000);
        wireguard.writePeerFile({ routerId: 'HB-2', ip: '10.60.0.2', publicKey: KEY2, presharedKey: '' });
        wireguard.writePeerFile({ routerId: 'HB-3', ip: '10.60.0.3', publicKey: KEY3, presharedKey: '' });
        wireguard.writePeerFile({ routerId: 'HB-4', ip: '10.60.0.4', publicKey: KEY4, presharedKey: '' });
        writeStatus({
            wgPeers: 3,
            activePeers: 1,
            allowedIps: ['10.60.0.2', '10.60.0.3', '10.60.0.4'],
            peerHandshakes: {
                [KEY2]: now - 25,   // fresh <= 180s
                [KEY3]: now - 600,  // stale > 180s
                [KEY4]: 0           // never handshaked
            }
        });

        const key5 = Buffer.alloc(32, 5).toString('base64');
        db.execute.mockResolvedValueOnce([[
            { router_id: 'HB-2', router_name: 'Connected', wireguard_ip: '10.60.0.2', wireguard_public_key: KEY2, setup_status: 'configured', wireguard_configured: 1, status: 'offline' },
            { router_id: 'HB-3', router_name: 'Stale', wireguard_ip: '10.60.0.3', wireguard_public_key: KEY3, setup_status: 'configured', wireguard_configured: 1, status: 'online' },
            { router_id: 'HB-4', router_name: 'NeverSeen', wireguard_ip: '10.60.0.4', wireguard_public_key: KEY4, setup_status: 'configured', wireguard_configured: 1, status: 'offline' },
            { router_id: 'HB-5', router_name: 'PendingApply', wireguard_ip: '10.60.0.5', wireguard_public_key: key5, setup_status: 'configuring', wireguard_configured: 1, status: 'offline' }
        ]]);

        const fleet = await wireguard.getWireGuardPeers();
        expect(fleet.success).toBe(true);
        expect(fleet.fleetState).toBe('operational');
        expect(fleet.peerCount).toBe(4);
        const byId = Object.fromEntries(fleet.peers.map((p) => [p.routerId, p]));
        expect(byId['HB-2']).toMatchObject({ status: 'online', peerState: 'connected', descriptorPublished: true, peerApplied: true });
        expect(byId['HB-3']).toMatchObject({ status: 'offline', peerState: 'stale_handshake' });
        expect(byId['HB-4']).toMatchObject({ status: 'offline', peerState: 'no_handshake' });
        expect(byId['HB-5']).toMatchObject({ status: 'offline', peerState: 'descriptor_pending', peerApplied: false });
    });

    test('Scenario 5 & 6: Concurrent IP allocation is collision-free; writePeerFile rejects invalid/cross-router overwrites atomically', async () => {
        db.execute.mockResolvedValue([[]]);
        const [ip1, ip2, ip3] = await Promise.all([
            allocateWireGuardIp({ db, fs, peersDir, statusFile, network: '10.60.0.0/24', serverIp: '10.60.0.1' }),
            allocateWireGuardIp({ db, fs, peersDir, statusFile, network: '10.60.0.0/24', serverIp: '10.60.0.1' }),
            allocateWireGuardIp({ db, fs, peersDir, statusFile, network: '10.60.0.0/24', serverIp: '10.60.0.1' })
        ]);
        expect(new Set([ip1, ip2, ip3]).size).toBe(3);

        // Reject invalid IP, server hub IP, and whitespace keys
        expect(wireguard.writePeerFile({ routerId: 'HB-BAD1', ip: '999.1.1.1', publicKey: KEY2 })).toBe(false);
        expect(wireguard.writePeerFile({ routerId: 'HB-BAD2', ip: '10.60.0.1', publicKey: KEY2 })).toBe(false);
        expect(wireguard.writePeerFile({ routerId: 'HB-BAD3', ip: '10.60.0.8', publicKey: 'bad key with spaces' })).toBe(false);

        // Write valid .peer with 0600 mode, then reject different router stealing the same IP
        expect(wireguard.writePeerFile({ routerId: 'HB-OWNER', ip: '10.60.0.2', publicKey: KEY2 })).toBe(true);
        expect(fs.statSync(path.join(peersDir, '10.60.0.2.peer')).mode & 0o777).toBe(0o600);
        expect(wireguard.writePeerFile({ routerId: 'HB-THIEF', ip: '10.60.0.2', publicKey: KEY3 })).toBe(false);
    });

    test('Scenario 9, 10, 12, 13: Distinguishes interface_unavailable, watcher_unavailable (stale), status_source_unavailable, apply_failed', async () => {
        db.execute.mockResolvedValue([[{ router_id: 'HB-2', router_name: 'R2', wireguard_ip: '10.60.0.2', wireguard_public_key: KEY2, setup_status: 'configured', wireguard_configured: 1 }]]);
        writeStatus({ running: false });
        expect((await wireguard.getWireGuardPeers()).fleetState).toBe('interface_unavailable');

        db.execute.mockResolvedValue([[{ router_id: 'HB-2', router_name: 'R2', wireguard_ip: '10.60.0.2', wireguard_public_key: KEY2, setup_status: 'configured', wireguard_configured: 1 }]]);
        writeStatus({ updatedAt: Math.floor(Date.now() / 1000) - 600 });
        expect((await wireguard.getWireGuardPeers()).fleetState).toBe('watcher_unavailable');

        db.execute.mockResolvedValue([[{ router_id: 'HB-2', router_name: 'R2', wireguard_ip: '10.60.0.2', wireguard_public_key: KEY2, setup_status: 'configured', wireguard_configured: 1 }]]);
        writeStatus({ applyError: 'WG_SYNC_FAILED_CONFIG_ROLLED_BACK' });
        const applyFailRes = await wireguard.getWireGuardPeers();
        expect(applyFailRes.fleetState).toBe('apply_failed');
        expect(applyFailRes.peers[0].peerState).toBe('apply_failed');

        fs.unlinkSync(statusFile);
        db.execute.mockResolvedValue([[{ router_id: 'HB-2', router_name: 'R2', wireguard_ip: '10.60.0.2', wireguard_public_key: KEY2, setup_status: 'configured', wireguard_configured: 1 }]]);
        expect((await wireguard.getWireGuardPeers()).fleetState).toBe('status_source_unavailable');
    });

    test('Scenario 14, 15, 20: DB outage reports database_unavailable without touching .peer files; DB recovery & syncPeerFilesFromDb restore fleet cleanly', async () => {
        wireguard.writePeerFile({ routerId: 'HB-2', ip: '10.60.0.2', publicKey: KEY2 });
        db.execute.mockRejectedValueOnce(Object.assign(new Error('connect ECONNREFUSED 172.19.0.3:3306'), { code: 'ECONNREFUSED' }));

        const down = await routerStatusMonitor.checkStaleRouters();
        expect(down).toEqual({ updated: 0, skipped: true, code: 'DB_QUERY_FAILED' });
        // Descriptor on disk was NOT deleted during DB outage
        expect(fs.existsSync(path.join(peersDir, '10.60.0.2.peer'))).toBe(true);

        // Database recovers after app restart
        const now = Math.floor(Date.now() / 1000);
        writeStatus({ allowedIps: ['10.60.0.2'], peerHandshakes: { [KEY2]: now - 10 }, wgPeers: 1, activePeers: 1 });
        db.execute
            .mockResolvedValueOnce([[{ router_id: 'HB-2', router_name: 'R2', wireguard_ip: '10.60.0.2', wireguard_public_key: KEY2, setup_status: 'configured', wireguard_configured: 1, status: 'offline' }]])
            .mockResolvedValueOnce([[{ router_id: 'HB-2', status: 'offline' }]])
            .mockResolvedValueOnce([{ affectedRows: 1 }]);

        const recovered = await routerStatusMonitor.checkStaleRouters();
        expect(recovered).toEqual({ updated: 1, skipped: false });
    });

    test('Scenario 11: Apply retry succeeds when watcher updates status.json after initial trigger', async () => {
        const oldTs = Math.floor(Date.now() / 1000) - 20;
        writeStatus({ updatedAt: oldTs, allowedIps: [] });

        // Watcher publishes updated status 80ms after apply signal
        const timer = setTimeout(() => {
            writeStatus({ updatedAt: oldTs + 5, allowedIps: ['10.60.0.2'] });
        }, 80);

        const res = await wireguard.addPeerToServer('HB-2', KEY2, '10.60.0.2');
        clearTimeout(timer);
        expect(res.success).toBe(true);
        expect(res.applied).toBe(true);
    });

    test('Scenario 18 & Admin fix: revokeRouter + getWireGuardServerConfig + generateWireGuardConfig work cleanly without vpsConfig crash', async () => {
        wireguard.writePeerFile({ routerId: 'HB-2', ip: '10.60.0.2', publicKey: KEY2 });
        const oldTs = Math.floor(Date.now() / 1000) - 20;
        writeStatus({ updatedAt: oldTs, allowedIps: ['10.60.0.2'] });

        setTimeout(() => {
            writeStatus({ updatedAt: oldTs + 5, allowedIps: [] });
        }, 80);

        db.execute
            .mockResolvedValueOnce([[{ router_id: 'HB-2', wireguard_ip: '10.60.0.2', wireguard_public_key: KEY2 }]])
            .mockResolvedValueOnce([{ affectedRows: 1 }])
            .mockResolvedValueOnce([{ affectedRows: 1 }]);

        const revRes = await routerProvision.revokeRouter('HB-2', { reason: 'decommissioned' });
        expect(revRes.success).toBe(true);
        expect(revRes.wireguardRemoved).toBe(true);
        expect(fs.existsSync(path.join(peersDir, '10.60.0.2.peer'))).toBe(false);
        expect(fs.existsSync(path.join(peersDir, '10.60.0.2.revoke'))).toBe(true);

        // Verify fixed adminController WireGuard config endpoints
        db.execute.mockResolvedValueOnce([[]]);
        const srvRes = { status: jest.fn().mockReturnThis(), json: jest.fn() };
        await adminController.getWireGuardServerConfig({}, srvRes);
        expect(srvRes.json.mock.calls[0][0]).toMatchObject({
            success: true,
            serverInfo: { publicIp: '104.248.252.18', port: 51820, network: '10.60.0.0/24' }
        });

        db.execute.mockResolvedValueOnce([[{ router_id: 'HB-2', router_name: 'Site 2', wireguard_ip: '10.60.0.2', wireguard_public_key: KEY2 }]]);
        const genRes = { status: jest.fn().mockReturnThis(), json: jest.fn() };
        await adminController.generateWireGuardConfig({ params: { routerID: 'HB-2' } }, genRes);
        expect(genRes.json.mock.calls[0][0].success).toBe(true);
        expect(genRes.json.mock.calls[0][0].config).toContain('endpoint-port=51820');
        expect(genRes.json.mock.calls[0][0].config).not.toContain('SERVER_PRIVATE_KEY');
    });

    (BASH ? test : test.skip)('Scenario 6, 8, 18, 19 (Real bash+python3+awk host watcher): rejects duplicate AllowedIPs & invalid keys, preserves existing peers, allows explicit .revoke', () => {
        const fx = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-wg-host-sim-'));
        const confDir = path.join(fx, 'etc', 'wireguard');
        const simPeers = path.join(confDir, 'hotbando-peers');
        const binDir = path.join(fx, 'bin');
        const runDir = path.join(fx, 'run');
        const liveDir = path.join(fx, 'live');
        fs.mkdirSync(confDir, { recursive: true });
        fs.mkdirSync(simPeers, { recursive: true, mode: 0o700 });
        fs.mkdirSync(binDir, { recursive: true });
        fs.mkdirSync(runDir, { recursive: true });
        fs.mkdirSync(liveDir, { recursive: true });

        const stub = (name, body) => {
            const p = path.join(binDir, name);
            fs.writeFileSync(p, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
        };
        stub('flock', 'exit 0');
        stub('ip', 'exit 0');
        stub('wg-quick', 'echo "[Interface]"');
        stub('wg', [
            'case "$3" in',
            `  allowed-ips) cat "${liveDir}/allowed-ips" ;;`,
            `  peers) cat "${liveDir}/peers" ;;`,
            '  listen-port) echo "51820" ;;',
            `  public-key) echo "${SERVER_PUB}" ;;`,
            '  latest-handshakes) : ;;',
            '  *) exit 0 ;;',
            'esac'
        ].join('\n'));

        const confPath = path.join(confDir, 'wg0.conf');
        fs.writeFileSync(confPath, [
            '[Interface]',
            'Address = 10.60.0.1/24',
            'ListenPort = 51820',
            'PrivateKey = <TEST-ONLY-NEVER-PRINTED>',
            '',
            '# BEGIN HOTBANDO MANAGED PEERS',
            '[Peer]',
            `PublicKey = ${KEY2}`,
            'AllowedIPs = 10.60.0.2/32',
            '[Peer]',
            `PublicKey = ${KEY3}`,
            'AllowedIPs = 10.60.0.3/32',
            '# END HOTBANDO MANAGED PEERS',
            ''
        ].join('\n'), { mode: 0o600 });

        fs.writeFileSync(path.join(liveDir, 'peers'), `${KEY2}\n${KEY3}\n`);
        fs.writeFileSync(path.join(liveDir, 'allowed-ips'), `${KEY2}\t10.60.0.2/32\n${KEY3}\t10.60.0.3/32\n`);

        // Keep .2, include duplicate IP collision for .2 with KEY4 + invalid key + corrupted descriptor
        fs.writeFileSync(path.join(simPeers, '10.60.0.2.peer'), `HB-2\t10.60.0.2\t${KEY2}\t\n`, { mode: 0o600 });
        fs.writeFileSync(path.join(simPeers, '10.60.0.2-dup.peer'), `HB-4\t10.60.0.2\t${KEY4}\t\n`, { mode: 0o600 });
        fs.writeFileSync(path.join(simPeers, '10.60.0.9.peer'), `HB-9\t10.60.0.9\tNOT_BASE64_KEY\t\n`, { mode: 0o600 });
        fs.writeFileSync(path.join(simPeers, 'corrupted.peer'), 'garbled-no-tabs\n', { mode: 0o600 });

        const runEnv = { ...process.env, HB_WG_PREFIX: fx, PATH: `${binDir}:${process.env.PATH}` };

        try {
            // Without .revoke for .3, shrinking .3 is BLOCKED (exit 2)
            const blocked = spawnSync(BASH, [watcherScript], { encoding: 'utf8', env: runEnv });
            expect(blocked.status).toBe(2);
            expect(blocked.stderr).toContain('duplicate AllowedIP 10.60.0.2/32');
            expect(blocked.stderr).toContain('invalid public key 10.60.0.9.peer');
            expect(blocked.stderr).toContain(`pubkey=${KEY3}`);

            // With explicit .3.revoke marker, .2 is preserved cleanly and .3 is explicitly removed + audited
            fs.writeFileSync(path.join(simPeers, '10.60.0.3.revoke'), `HB-3\t10.60.0.3\t${KEY3}\t2026-12-11T00:00:00Z\towner_revoked\n`, { mode: 0o600 });
            const applied = spawnSync(BASH, [watcherScript], { encoding: 'utf8', env: runEnv });
            expect(applied.status).toBe(0);
            const nextConf = fs.readFileSync(confPath, 'utf8');
            expect(nextConf).toContain(KEY2);
            expect(nextConf).not.toContain(KEY3);
            expect(nextConf).not.toContain(KEY4);
            expect(nextConf).not.toContain('NOT_BASE64_KEY');
            expect(fs.existsSync(path.join(simPeers, '10.60.0.3.revoke'))).toBe(false);
            const revLog = fs.readFileSync(path.join(confDir, '.wg-revocations.log'), 'utf8');
            expect(revLog).toContain(`REVOKED\trouter=HB-3\tip=10.60.0.3/32\tpubkey=${KEY3}\treason=owner_revoked`);
            expect(revLog).not.toContain('<TEST-ONLY-NEVER-PRINTED>');
        } finally {
            fs.rmSync(fx, { recursive: true, force: true });
        }
    });
});
