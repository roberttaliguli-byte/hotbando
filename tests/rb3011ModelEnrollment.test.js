// Model-first enrollment: registry binding and the isolated RB3011UiAS scripts.

process.env.PUBLIC_BASE_URL = 'https://example.test';
delete process.env.MIKROTIK_API_PASSWORD;
delete process.env.HOTSPOT_ADMIN_PASSWORD;

jest.mock('../config/database', () => ({ execute: jest.fn(async () => [[]]), query: jest.fn(async () => [[]]) }));
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../utils/wireguard', () => ({
    generateKeyPair: jest.fn(() => ({ publicKey: 'PUB', privateKey: 'PRIV' })),
    generatePresharedKey: jest.fn(() => 'PSK'),
    getNextAvailableIp: jest.fn(async () => '10.7.0.5'),
    ensureServerKeys: jest.fn(() => ({ publicKey: 'SERVERPUBKEY' })),
    listenPort: 51820,
    networkCidr: '10.7.0.0/16',
    serverIp: '10.7.0.1'
}));
jest.mock('../utils/encryption', () => ({ encrypt: (v) => `enc:${v}` }));
jest.mock('../utils/routerIdentity', () => ({ resolveRouterIdentity: jest.fn(), normalizeRouterId: (v) => v }));

const models = require('../utils/routerModels');
const rb3011 = require('../utils/routerProvisionRb3011');
const routerProvision = require('../utils/routerProvision');

const ID = '097df105-5ac8-4c53-8108-9418ecc6e098';
const base = {
    sessionId: ID,
    preparationToken: 'p'.repeat(43),
    registrationSecret: 's'.repeat(43),
    expectedSerial: 'HFE09F8GY7Q',
    routerID: 'HB-HFE09F8GY7Q',
    assignedIp: '10.7.0.5',
    credentials: { heartbeatToken: 'h'.repeat(43) },
    router: { router_name: 'RB3011 Shop' },
    wireguard: { routerPrivateKey: 'PRIVATEKEY', serverPublicKey: 'SERVERPUBLICKEY' },
    server: { ip: '85.1.2.3', port: 51820, networkCidr: '10.7.0.0/16' }
};

// RouterOS rejects a whole .rsc import on an unbalanced quote/bracket, so the
// generated model-specific script must be structurally balanced.
function balanced(source) {
    const pairs = { ')': '(', '}': '{', ']': '[' };
    const stack = [];
    let quoted = false;
    let escaped = false;
    let comment = false;
    for (const char of source) {
        if (comment) { if (char === '\n') comment = false; continue; }
        if (quoted) {
            if (escaped) escaped = false;
            else if (char === '\\') escaped = true;
            else if (char === '"') quoted = false;
            continue;
        }
        if (char === '"') { quoted = true; continue; }
        if (char === '#') { comment = true; continue; }
        if ('({['.includes(char)) stack.push(char);
        if (')}]'.includes(char) && stack.pop() !== pairs[char]) return false;
    }
    return stack.length === 0 && !quoted;
}

describe('MikroTik model registry', () => {
    test('only explicit, known models can be selected', () => {
        expect(models.listModels()).toEqual([expect.objectContaining({
            id: 'RB3011UiAS', hasBuiltInWifi: false, apInterface: 'ether2', wanInterface: 'ether1'
        })]);
        expect(models.resolveModel('rb3011uias').id).toBe('RB3011UiAS');
        expect(() => models.resolveModel('')).toThrow(/Select a MikroTik model/);
        expect(() => models.resolveModel('RB5009UGS+IN')).toThrow(/Unsupported MikroTik model/);
    });

    test('board-name and minimum version are enforced for the selected model', () => {
        expect(models.modelForBoardName('RB3011UiAS').id).toBe('RB3011UiAS');
        expect(() => models.modelForBoardName('RB5009UGS+IN')).toThrow(/does not match/);
        const model = models.resolveModel('RB3011UiAS');
        expect(models.hasRequiredRouterOsVersion('7.19.2 (stable)', model)).toBe(true);
        expect(models.hasRequiredRouterOsVersion('7.18.2 (stable)', model)).toBe(false);
    });
});

describe('isolated RB3011UiAS scripts', () => {
    test('steps 1 and 2 check the board before any enrollment request', () => {
        const preparation = rb3011.generateRb3011PreparationScript(base);
        const registration = rb3011.generateRb3011RegistrationScript(base);
        for (const script of [preparation, registration]) {
            expect(script).toContain('# HOTBANDO RB3011UiAS');
            expect(script).toContain('[/system resource get board-name]');
            expect(script).toContain('"RB3011UiAS"');
            expect(script).toContain('[:tonum [:pick $hbRouterOsVersion');
            expect(script).toContain('check-certificate=yes');
            expect(balanced(script)).toBe(true);
        }
        expect(preparation).toContain('/api/zero-touch/prepare');
        expect(registration).toContain('/api/zero-touch/register');
    });

    test('preparation verifies trust anchors and NTP before HTTPS enrollment', () => {
        const script = rb3011.generateRb3011PreparationScript(base);
        expect(script.indexOf('builtin-trust-anchors=trusted')).toBeLessThan(script.indexOf('/api/zero-touch/prepare'));
        expect(script).toContain('builtin-trust-store=all');
        expect(script.indexOf('builtin-trust-store=all')).toBeLessThan(script.indexOf('/api/zero-touch/prepare'));
        expect(script.indexOf('/system ntp client get status')).toBeLessThan(script.indexOf('/api/zero-touch/prepare'));
        expect(script).toContain('# HOTBANDO-PREPARATION-VERIFIED-V1');
        expect(script).toContain('Do not paste it line by line');
    });

    test('controlled configuration uses ether2 as wired AP and never emits radio commands', () => {
        const script = rb3011.generateRb3011ProvisionScript(base);
        expect(script).toContain('ether2');
        expect(script).toContain('bridge-hotbando');
        expect(script).toContain('HotBando wired AP port');
        expect(script).toContain('ether3";"ether4');
        expect(script.toLowerCase()).not.toContain('/interface wireless');
        expect(script.toLowerCase()).not.toContain('/interface wifi');
        expect(script).not.toContain('configuration.ssid');
        expect(script).toContain('hotbando-config-revision.txt');
        expect(script).toContain('&setup_complete=1&config_revision=');
        expect(balanced(script)).toBe(true);
        expect(Buffer.byteLength(script)).toBeLessThan(58000);
    });

    test('generic generator is not affected when no model is selected', () => {
        const generic = routerProvision.generateProvisionScript({
            router: { router_name: 'Other', model: 'RB5009UGS+IN' },
            routerID: 'HB-OTHER', assignedIp: '10.7.0.6',
            credentials: { heartbeatToken: 'h'.repeat(43) },
            wireguard: {
                routerPublicKey: 'PUB', routerPrivateKey: 'PRIV',
                serverPublicKey: 'SERVERPUBKEY', presharedKey: 'PSK'
            }
        });
        expect(generic).toContain('/interface wireless find');
        expect(generic).toContain('/interface wifi find');
    });

    test('model dispatch serves the isolated script only for the selected model', () => {
        const prep = routerProvision.generateBootstrapScript({ ...base, modelId: 'RB3011UiAS' });
        expect(prep).toContain('# HOTBANDO RB3011UiAS PREPARATION V1');
        const reg = routerProvision.generateRegistrationScript({ ...base, modelId: 'RB3011UiAS' });
        expect(reg).toContain('# HOTBANDO RB3011UiAS REGISTRATION V1');
        const config = routerProvision.generateProvisionScript({ ...base, modelId: 'RB3011UiAS' });
        expect(config).toContain('controlled configuration');
    });
});
