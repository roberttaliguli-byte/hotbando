const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('../config/database', () => ({ execute: jest.fn() }));
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));

const envKeys = ['WG_SERVER_PUBLIC_KEY', 'WG_STATUS_FILE', 'WG_NETWORK', 'WG_SERVER_IP', 'WG_PORT'];
const originalEnv = Object.fromEntries(envKeys.map(name => [name, process.env[name]]));

function loadService(publicKey, statusPath) {
    jest.resetModules();
    if (publicKey === undefined) delete process.env.WG_SERVER_PUBLIC_KEY;
    else process.env.WG_SERVER_PUBLIC_KEY = publicKey;
    process.env.WG_STATUS_FILE = statusPath;
    process.env.WG_NETWORK = '10.60.0.0/24';
    process.env.WG_SERVER_IP = '10.60.0.1';
    process.env.WG_PORT = '51820';
    return require('../utils/wireguard');
}

describe('configured WireGuard server public key validation', () => {
    let dir;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-wg-key-')); });
    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
        for (const name of envKeys) {
            if (originalEnv[name] === undefined) delete process.env[name];
            else process.env[name] = originalEnv[name];
        }
    });

    test('accepts canonical 32-byte public keys without obtaining a private key', () => {
        const key = Buffer.alloc(32, 9).toString('base64');
        const service = loadService(key, path.join(dir, 'missing-status.json'));
        expect(service.ensureServerKeys()).toEqual({ publicKey: key, privateKey: null });
    });

    test.each(['not-a-wireguard-key', 'CHANGE_ME_SERVER_WG_PUBLIC_KEY', '<public-key>', Buffer.alloc(32).toString('base64')])(
        'rejects malformed or placeholder key configuration without echoing the value', value => {
            const service = loadService(value, path.join(dir, 'missing-status.json'));
            try {
                service.ensureServerKeys();
                throw new Error('expected key validation to fail');
            } catch (error) {
                expect(error.code).toBe('WG_SERVER_PUBLIC_KEY_INVALID');
                expect(error.message).not.toContain(value);
            }
        }
    );

    test('accepts a valid public key from fresh host status when no environment key is set', () => {
        const key = Buffer.alloc(32, 4).toString('base64');
        const statusPath = path.join(dir, 'status.json');
        fs.writeFileSync(statusPath, JSON.stringify({ serverPublicKey: key }));
        const service = loadService(undefined, statusPath);
        expect(service.ensureServerKeys()).toEqual({ publicKey: key, privateKey: null });
    });
});
