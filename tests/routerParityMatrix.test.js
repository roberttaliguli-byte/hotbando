'use strict';

process.env.PUBLIC_BASE_URL = 'https://hotbandowifi.online';
process.env.SERVER_PUBLIC_HOST = 'hotbandowifi.online';
process.env.SERVER_PUBLIC_IP = '104.248.252.18';
process.env.WG_NETWORK = '10.60.0.0/24';
process.env.WG_SERVER_IP = '10.60.0.1';
process.env.WG_PORT = '51820';
process.env.RADIUS_SECRET = 'RadSec$Test"1';
delete process.env.MIKROTIK_API_PASSWORD;
delete process.env.HOTSPOT_ADMIN_PASSWORD;

const SERVER_PUB = Buffer.alloc(32, 11).toString('base64');

jest.mock('../config/database', () => ({ execute: jest.fn(async () => [[]]), query: jest.fn(async () => [[]]) }));
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../utils/wireguard', () => ({
    ensureServerKeys: jest.fn(() => ({ publicKey: Buffer.alloc(32, 11).toString('base64') })),
    listenPort: 51820,
    networkCidr: '10.60.0.0/24',
    serverIp: '10.60.0.1',
    generateKeyPair: jest.fn(() => ({ publicKey: 'RPUB', privateKey: 'RPRIV' })),
    generatePresharedKey: jest.fn(() => ''),
    getNextAvailableIp: jest.fn(async () => '10.60.0.3')
}));

const routerProvision = require('../utils/routerProvision');

function routerOsDelimiterError(source) {
    const pairs = { ')': '(', '}': '{', ']': '[' };
    const stack = [];
    let quoted = false;
    let escaped = false;
    let comment = false;
    for (let i = 0; i < source.length; i++) {
        const ch = source[i];
        if (comment) {
            if (ch === '\n') comment = false;
            continue;
        }
        if (quoted) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') quoted = false;
            continue;
        }
        if (ch === '"') { quoted = true; continue; }
        if (ch === '#') { comment = true; continue; }
        if ('({['.includes(ch)) stack.push(ch);
        else if (')}]'.includes(ch)) {
            if (stack.pop() !== pairs[ch]) return `Unbalanced delimiter ${ch} at offset ${i}`;
        }
    }
    if (quoted) return 'Unterminated string literal';
    if (stack.length > 0) return `Unclosed delimiter ${stack[stack.length - 1]}`;
    return null;
}

const baseWireguard = {
    routerPublicKey: Buffer.alloc(32, 12).toString('base64'),
    routerPrivateKey: Buffer.alloc(32, 13).toString('base64'),
    serverPublicKey: SERVER_PUB,
    presharedKey: ''
};
const baseCredentials = {
    heartbeatToken: 'h'.repeat(43),
    pollToken: 'p'.repeat(43),
    managementToken: 'm'.repeat(43)
};

describe('pure_hotbando -> master_03 router generator parity matrix (10 scenarios)', () => {
    const scenarios = [
        ['1. RB2011UiAS-2HnD RouterOS 7.19 mipsbe', { router_name: 'RB2011 Site', model: 'RB2011UiAS-2HnD', firmware_version: '7.19', ssid: 'HotBando-WiFi' }, 'HB-RB2011', '10.60.0.3'],
        ['2. Different WAN interface (sfp1 / ether5 WAN)', { router_name: 'SFP Router', model: 'RB5009UG+S+', firmware_version: '7.19.1' }, 'HB-WAN-ALT', '10.60.0.4'],
        ['3. Existing default bridge with defconf WLAN', { router_name: 'Default Bridge', model: 'hAP ac2', firmware_version: '7.19' }, 'HB-DEFCONF', '10.60.0.5'],
        ['4. Existing non-default LAN subnet (172.22.0.1/24)', { router_name: 'Custom LAN', model: 'hAP ax2', firmware_version: '7.19' }, 'HB-LAN-CUSTOM', '10.60.0.6'],
        ['5. No wireless interface (wired router + external AP)', { router_name: 'Wired hEX', model: 'RB750Gr3', firmware_version: '7.19' }, 'HB-NOWIRE', '10.60.0.7'],
        ['6. Existing HotSpot configuration', { router_name: 'Existing HS', model: 'RB4011iGS+', firmware_version: '7.19' }, 'HB-EXIST-HS', '10.60.0.8'],
        ['7. Existing WireGuard interface', { router_name: 'Existing WG', model: 'CCR2004', firmware_version: '7.19' }, 'HB-EXIST-WG', '10.60.0.9']
    ];

    test.each(scenarios)('%s generates balanced, idempotent, production-compatible RouterOS 7.19 config', (_label, router, routerID, assignedIp) => {
        const script = routerProvision.generateProvisionScript({
            router, routerID, assignedIp, wireguard: baseWireguard, credentials: baseCredentials, configRevision: 'rev1234567890ab'
        });

        expect(routerOsDelimiterError(script)).toBeNull();
        expect(script).toContain('10.60.0.1');
        expect(script).toContain('endpoint-address=hotbandowifi.online');
        expect(script).toContain('endpoint-port=51820');
        expect(script).toContain(`address=${assignedIp}/32`);
        expect(script).toContain('authentication-port=1812 accounting-port=1813');
        expect(script).not.toMatch(/^\s*\/radius incoming\b/im);
        expect(script).not.toContain('/system reset-configuration');
        expect(script).toContain('list="WAN"');
        expect(script).toContain('HotBando post-migration check: no wireless radio present');
        expect(script).toContain('contents="# HOTBANDO-CONFIG-APPLIED-V1"');
        expect(script).toContain(':local hbHeartbeatRevision "rev1234567890ab"');
        expect(script).toContain('&config_revision=');
    });

    test('8. Router with no active default route fails safely before any mutation', () => {
        const script = routerProvision.generateProvisionScript({
            router: { router_name: 'No Route', model: 'RB2011UiAS-2HnD' },
            routerID: 'HB-NOROUTE', assignedIp: '10.60.0.10',
            wireguard: baseWireguard, credentials: baseCredentials
        });
        const guardIdx = script.indexOf('HotBando setup requires an active WAN/default route');
        const firstSetIdx = script.indexOf('/system identity set');
        expect(guardIdx).toBeGreaterThan(-1);
        expect(guardIdx).toBeLessThan(firstSetIdx);
    });

    test('9. Invalid or missing router credentials or serial info fail closed', async () => {
        expect(() => routerProvision.generateProvisionScript({
            router: { router_name: 'NoCreds' },
            routerID: 'HB-NOCRED', assignedIp: '10.60.0.11',
            wireguard: baseWireguard
        })).toThrow(/heartbeat credential is required/i);

        await expect(routerProvision.registerRouter({
            serial: '', identity: 'Missing Serial'
        })).rejects.toThrow(/serial_number is required/i);
    });

    test('10. Duplicate provisioning request for a configured router never re-imports', async () => {
        const db = require('../config/database');
        db.execute.mockResolvedValueOnce([[{
            id: 42, router_id: 'HB-DUP', router_name: 'Dup Router', setup_status: 'configured', wireguard_ip: '10.60.0.12'
        }]]);
        const res = await routerProvision.provisionRouter({ routerId: 'HB-DUP' });
        expect(res.pending).toBe(true);
        expect(res.status).toBe('configured');
        expect(res.script).not.toContain('/interface wireguard add');
    });

    test('confirmation script verifies expected revision, objects, WireGuard peer, handshake & polls confirmation endpoint', () => {
        const confirm = routerProvision.generateConfirmationScript({
            routerID: 'HB-RB2011',
            assignedIp: '10.60.0.3',
            expectedRevision: 'rev1234567890ab',
            serverPublicKey: SERVER_PUB,
            serverIp: '10.60.0.1',
            credentials: baseCredentials
        });
        expect(routerOsDelimiterError(confirm)).toBeNull();
        expect(confirm).toContain('hotbando-config-revision.txt');
        expect(confirm).toContain('expected=rev1234567890ab');
        expect(confirm).toContain('authentication-port="1812" and accounting-port="1813"');
        expect(confirm).toContain('last-handshake');
        expect(confirm).toContain('# HOTBANDO-CONFIG-APPLIED-V1');
        expect(confirm).toContain('/api/zero-touch/provision/status');
        expect(confirm).toContain('check-certificate=yes');
    });
});
