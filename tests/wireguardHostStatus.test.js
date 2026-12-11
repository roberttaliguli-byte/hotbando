const fs = require('fs');
const os = require('os');
const path = require('path');
const {
    readStatusFile,
    validateHostIdentity,
    statusFilePath
} = require('../utils/wireguardHostStatus');

const PUBLIC_KEY = Buffer.alloc(32, 7).toString('base64');
const expected = {
    interfaceName: 'wg0',
    listenPort: 51820,
    serverIp: '10.60.0.1',
    network: '10.60.0.0/24',
    serverPublicKey: PUBLIC_KEY
};

function status(overrides = {}) {
    return {
        running: true,
        interface: 'wg0',
        interfaceAddress: '10.60.0.1/24',
        serverPublicKey: PUBLIC_KEY,
        listenPort: 51820,
        applyBlocked: false,
        updatedAt: Math.floor(Date.now() / 1000),
        ...overrides
    };
}

describe('WireGuard host identity status', () => {
    test('accepts only a fresh status matching the existing interface, address, port and public key', () => {
        expect(validateHostIdentity(status(), expected).serverPublicKey).toBe(PUBLIC_KEY);
    });

    test.each([
        ['down interface', { running: false }, 'WG_HOST_INTERFACE_DOWN'],
        ['different interface', { interface: 'wg1' }, 'WG_HOST_INTERFACE_MISMATCH'],
        ['different subnet', { interfaceAddress: '10.60.0.1/16' }, 'WG_HOST_NETWORK_MISMATCH'],
        ['different port', { listenPort: 443 }, 'WG_HOST_PORT_MISMATCH'],
        ['invalid key', { serverPublicKey: 'not-a-key' }, 'WG_HOST_PUBLIC_KEY_MISSING'],
        ['zero key', { serverPublicKey: Buffer.alloc(32).toString('base64') }, 'WG_HOST_PUBLIC_KEY_MISSING'],
        ['foreign key', { serverPublicKey: Buffer.alloc(32, 8).toString('base64') }, 'WG_SERVER_PUBLIC_KEY_MISMATCH'],
        ['stale data', { updatedAt: 1 }, 'WG_HOST_STATUS_STALE'],
        ['apply blocked', { applyBlocked: true }, 'WG_HOST_APPLY_BLOCKED'],
        ['apply error', { applyError: 'WG_SYNC_FAILED_CONFIG_ROLLED_BACK' }, 'WG_HOST_APPLY_FAILED']
    ])('rejects %s', (_name, overrides, code) => {
        expect(() => validateHostIdentity(status(overrides), expected)).toThrow(expect.objectContaining({ code }));
    });

    test('reads status.json from the directory layout Docker may create for the bind source', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-wg-status-'));
        try {
            fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify(status()));
            expect(statusFilePath(dir)).toBe(path.join(dir, 'status.json'));
            expect(readStatusFile(dir).serverPublicKey).toBe(PUBLIC_KEY);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test('does not accept malformed JSON or a directory with no status file', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-wg-status-invalid-'));
        try {
            expect(() => readStatusFile(dir)).toThrow(expect.objectContaining({ code: 'WG_HOST_STATUS_UNAVAILABLE' }));
            fs.writeFileSync(path.join(dir, 'status.json'), '{');
            expect(() => readStatusFile(dir)).toThrow(expect.objectContaining({ code: 'WG_HOST_STATUS_INVALID' }));
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
