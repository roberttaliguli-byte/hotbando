const { redactQuery, redactFields, SENSITIVE_KEYS } = require('../utils/logRedaction');
const { safeSecretEqual } = require('../utils/secretComparison');
const fs = require('fs');
const path = require('path');

describe('request log redaction', () => {
    test('redacts registration secrets but keeps diagnostic parameters', () => {
        const safe = redactQuery({
            secret: 'super-secret-value',
            router_id: 'RT-001',
            serial: 'S-001',
            auto_connect: '1'
        });
        expect(safe.secret).toBe('[REDACTED]');
        expect(safe.router_id).toBe('RT-001');
        expect(safe.serial).toBe('S-001');
        expect(safe.auto_connect).toBe('1');
    });

    test('covers case-insensitive sensitive field names', () => {
        const safe = redactFields({ Password: 'x', 'X-CSRF-Token': 'y', token: 'z', ip: '1.2.3.4' });
        expect(safe.Password).toBe('[REDACTED]');
        expect(safe.token).toBe('[REDACTED]');
        expect(safe.ip).toBe('1.2.3.4');
        expect(SENSITIVE_KEYS.has('registration_secret')).toBe(true);
    });

    test('does not mutate the original request object', () => {
        const original = { secret: 'abc' };
        redactQuery(original);
        expect(original.secret).toBe('abc');
    });

    test('recursively redacts router passwords in structured request-body logs', () => {
        const safe = redactFields({
            router: { apiPassword: 'secret-value', username: 'operator' },
            password: 'top-level-secret',
            nested: [{ mikrotik_password: 'array-secret' }]
        });
        expect(JSON.stringify(safe)).not.toContain('secret-value');
        expect(JSON.stringify(safe)).not.toContain('top-level-secret');
        expect(JSON.stringify(safe)).not.toContain('array-secret');
        expect(safe.router.username).toBe('operator');
    });
});

test('Routers UI posts credentials in JSON over same-origin requests', () => {
    const source = fs.readFileSync(path.join(__dirname, '../frontend/src/views/admin/Routers.vue'), 'utf8');
    expect(source).toContain("adminPost('/mikrotik-setup/detect', {");
    expect(source).toContain('password: detectForm.value.password');
    expect(source).toContain("fetch('/api/admin/mikrotik-setup/configure', {");
    expect(source).toContain("headers: { 'Content-Type': 'application/json' }");
    expect(source).toContain("credentials: 'same-origin'");
    expect(source).toContain("window.location.protocol === 'https:' || localDevelopment");
    expect(source).toContain('if (!hasSecureCredentialTransport())');
    expect(source).not.toMatch(/(?:\?|&)(?:password|user)=/i);
});

test('global request logger does not serialize request bodies', () => {
    const source = fs.readFileSync(path.join(__dirname, '../index.js'), 'utf8');
    const logger = source.slice(source.indexOf("logger.info('GLOBAL REQUEST'"), source.indexOf("logger.info('GLOBAL REQUEST'") + 260);
    expect(logger).toContain('query: redactQuery(req.query)');
    expect(logger).not.toContain('req.body');
});

describe('shared secret comparison', () => {
    test('accepts equal and rejects unequal secrets with existing boolean semantics', () => {
        expect(safeSecretEqual('same-secret', 'same-secret')).toBe(true);
        expect(safeSecretEqual('same-secret', 'other-secret')).toBe(false);
        expect(safeSecretEqual('', 'x')).toBe(false);
        expect(safeSecretEqual(null, 'x')).toBe(false);
    });
});
