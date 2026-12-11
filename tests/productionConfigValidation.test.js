const fs = require('fs');
const os = require('os');
const path = require('path');
const { validateConfig, runCli } = require('../scripts/validate-production-config');

const publicKey = Buffer.alloc(32, 7).toString('base64');
const valid = {
    DB_PASSWORD: 'a'.repeat(32),
    DB_ROOT_PASSWORD: 'b'.repeat(32),
    REDIS_PASSWORD: 'c'.repeat(32),
    SESSION_SECRET: 'd'.repeat(32),
    ROUTER_REGISTRATION_SECRET: 'e'.repeat(32),
    ENCRYPTION_KEY: 'f'.repeat(64),
    WG_NETWORK: '10.60.0.0/24',
    WG_SERVER_IP: '10.60.0.1',
    WG_PORT: '51820',
    WG_SERVER_PUBLIC_KEY: publicKey,
    SERVER_PUBLIC_HOST: 'hotbandowifi.online',
    RADIUS_SECRET: 'g'.repeat(24),
    CLICKPESA_TEST_MODE: 'true'
};

function byName(checks, name) {
    return checks.find(check => check.name === name);
}

describe('production configuration preflight', () => {
    test('accepts a complete non-placeholder environment without outputting values', () => {
        const checks = validateConfig(valid);
        expect(checks.every(check => check.status === 'PASS')).toBe(true);
    });

    test('rejects a placeholder server key and invalid network/address relationship', () => {
        const checks = validateConfig({ ...valid, WG_SERVER_PUBLIC_KEY: 'CHANGE_ME_PUBLIC_KEY', WG_SERVER_IP: '192.0.2.1' });
        expect(byName(checks, 'WG_SERVER_PUBLIC_KEY').status).toBe('FAIL');
        expect(byName(checks, 'WG_SERVER_IP').status).toBe('FAIL');
    });

    test('requires live ClickPesa credentials when test mode is off', () => {
        const checks = validateConfig({ ...valid, CLICKPESA_TEST_MODE: 'false' });
        expect(byName(checks, 'CLICKPESA_CLIENT_ID').status).toBe('FAIL');
        expect(byName(checks, 'CLICKPESA_API_KEY').status).toBe('FAIL');
        expect(byName(checks, 'CLICKPESA_CHECKSUM_KEY').status).toBe('FAIL');
    });

    test('CLI reports variable names and outcomes, never supplied secret values', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-config-check-'));
        const envPath = path.join(dir, '.env');
        const privateSentinel = 'private-value-that-must-not-be-printed';
        fs.writeFileSync(envPath, `SESSION_SECRET=${privateSentinel}\n`);
        let output = '';
        const write = jest.spyOn(process.stdout, 'write').mockImplementation(chunk => {
            output += String(chunk);
            return true;
        });
        const status = runCli(['--env-file', envPath], {});
        write.mockRestore();
        expect(status).toBe(1);
        expect(output).toContain('SESSION_SECRET=PASS');
        expect(output).not.toContain(privateSentinel);
        fs.rmSync(dir, { recursive: true, force: true });
    });
});
