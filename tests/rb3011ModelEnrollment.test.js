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
    server: { ip: '10.60.0.1', publicHost: 'hotbandowifi.online', port: 51820, networkCidr: '10.60.0.0/24' }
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
        expect(models.listModels()).toEqual(expect.arrayContaining([
            expect.objectContaining({
                id: 'RB3011UiAS', hasBuiltInWifi: false, apInterface: 'bridge-hotbando', wanInterface: 'ether1',
                managementInterface: 'ether2',
                apInterfaces: ['ether3', 'ether4', 'ether5', 'ether6', 'ether7', 'ether8', 'ether9', 'ether10', 'sfp1']
            }),
            expect.objectContaining({
                id: 'RB2011UiAS-2HnD', hasBuiltInWifi: true, apInterface: 'bridge-hotbando', wanInterface: 'ether1',
                apInterfaces: ['wlan1']
            }),
            expect.objectContaining({
                id: 'MIKROTIK-WIRELESS', hasBuiltInWifi: true, apInterface: 'bridge-hotbando', wanInterface: 'ether1'
            })
        ]));
        expect(models.listModels()).toHaveLength(3);
        expect(models.resolveModel('rb3011uias').id).toBe('RB3011UiAS');
        expect(models.resolveModel('RB2011UiAS-2HnD').id).toBe('RB2011UiAS-2HnD');
        expect(models.resolveModel('MIKROTIK-WIRELESS').id).toBe('MIKROTIK-WIRELESS');
        expect(models.matchesSelectedModel('MIKROTIK-WIRELESS', 'C52iG-5HaxD2HaxD')).toBe(true);
        expect(models.matchesSelectedModel('MIKROTIK-WIRELESS', 'RB3011UiAS')).toBe(false);
        expect(() => models.resolveModel('')).toThrow(/Select a MikroTik model/);
        expect(() => models.resolveModel('RB5009UGS+IN')).toThrow(/Unsupported MikroTik model/);
    });

    test('board-name and minimum version are enforced for the selected model', () => {
        expect(models.modelForBoardName('RB3011UiAS').id).toBe('RB3011UiAS');
        expect(models.modelForBoardName('RB2011UiAS-2HnD').id).toBe('RB2011UiAS-2HnD');
        expect(() => models.modelForBoardName('RB5009UGS+IN')).toThrow(/does not match/);
        const model = models.resolveModel('RB3011UiAS');
        expect(models.hasRequiredRouterOsVersion('7.18.2 (stable)', model)).toBe(true);
        expect(models.hasRequiredRouterOsVersion('7.19.2 (stable)', model)).toBe(true);
        expect(models.hasRequiredRouterOsVersion('7.17.9 (stable)', model)).toBe(false);
    });
});

describe('isolated RB3011UiAS scripts', () => {
    test('steps 1 and 2 check the board before any enrollment request and wrap in block scope', () => {
        const preparation = rb3011.generateRb3011PreparationScript(base);
        const registration = rb3011.generateRb3011RegistrationScript(base);
        for (const script of [preparation, registration]) {
            expect(script.trimStart().startsWith('{')).toBe(true);
            expect(script.trimEnd().endsWith('}')).toBe(true);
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

    test('preparation safely pins ISRG Root X1 for RouterOS 7.18.2 without parse errors and enables built-in trust on 7.19+', () => {
        const script = rb3011.generateRb3011PreparationScript(base);
        expect(script).toContain('builtin-trust-anchors=trusted');
        expect(script.indexOf('builtin-trust-anchors=trusted')).toBeLessThan(script.indexOf('/api/zero-touch/prepare'));
        expect(script).toContain('builtin-trust-store=all');
        expect(script.indexOf('builtin-trust-store=all')).toBeLessThan(script.indexOf('/api/zero-touch/prepare'));
        // Never emit bare builtin-trust-* commands outside :parse strings (RouterOS 7.18.2 rejects them at parse time)
        expect(script).not.toMatch(/\/certificate\/settings\/set builtin-trust-anchors=trusted\s*\}/);
        expect(script).toContain('[:parse "/certificate/settings/set builtin-trust-anchors=trusted"]');
        expect(script).toContain('hb-isrg-root-x1.pem');
        expect(script).toContain('96bcec06264976f37460779acf28c5a7cfe8a3c0aae11a8ffcee05c0bddf08c6');
        expect(script.indexOf('/system ntp client get status')).toBeLessThan(script.indexOf('/api/zero-touch/prepare'));
        expect(script).toContain('[:typeof [:find $hbClockDate "1970"]] != "nil"');
        expect(script).not.toMatch(/!= nil\b/);
        expect(script).toContain('# HOTBANDO-PREPARATION-VERIFIED-V1');
    });

    test('controlled configuration reserves ether2 for admin management, uses other non-WAN ports as wired APs, and adds DoT/fasttrack safety', () => {
        const script = rb3011.generateRb3011ProvisionScript(base);
        expect(script).toContain(':local hbClientPorts {"ether3";"ether4";"ether5";"ether6";"ether7";"ether8";"ether9";"ether10";"sfp1"}');
        expect(script).toContain('/ip address add address=192.168.99.1/24 interface="ether2"');
        expect(script).toContain('/ip pool add name="hotbando-mgmt-pool" ranges=192.168.99.10-192.168.99.254');
        expect(script).toContain('/ip dhcp-server add name="hotbando-mgmt-dhcp" interface="ether2"');
        expect(script).toContain('HotBando admin management isolation');
        expect(script).not.toContain('/interface bridge port add bridge="bridge-hotbando" interface="ether2"');
        expect(script).toContain('bridge-hotbando');
        expect(script).toContain('HotBando client AP port');
        expect(script).not.toContain('HotBando wired AP port');
        expect(script).not.toContain('hbLanPort');
        expect(script).toContain('ether1 must remain the ISP WAN; left unchanged');
        expect(script).toContain('endpoint-address=hotbandowifi.online endpoint-port=51820 allowed-address=10.60.0.1/32');
        expect(script).toContain('/ip route add dst-address=10.60.0.1/32 gateway="wg-hotbando"');
        expect(script).toContain('/radius add address=10.60.0.1');
        expect(script).toContain('HotBando DoT fast-fallback');
        expect(script).toContain('HotBando no-fasttrack');
        expect(script.toLowerCase()).not.toContain('/interface wireless');
        expect(script.toLowerCase()).not.toContain('/interface wifi');
        expect(script).not.toContain('configuration.ssid');
        expect(script).toContain('hotbando-config-revision.txt');
        expect(script).toContain('&setup_complete=1&config_revision=');
        expect(balanced(script)).toBe(true);
        expect(Buffer.byteLength(script)).toBeLessThan(58000);
    });

    test('preflights every AP port, verifies ether1 stays WAN, and restores all client ports on failure', () => {
        const script = rb3011.generateRb3011ProvisionScript(base);
        expect(script).toContain(':foreach hbClientPort in=$hbClientPorts do={');
        expect(script).toContain(':local hbWanOnHotspot [/interface bridge port find where interface="ether1" and bridge="bridge-hotbando"]');
        expect(script).toContain('HB check: client AP ports / ether1 WAN');
        expect(script).toContain('client AP ports and ether2 were restored to the factory bridge');
        expect(script).toContain('/interface bridge port set [find interface=$hbClientPort and bridge="bridge-hotbando" and comment="HotBando client AP port"] bridge="bridge" comment="defconf"');
        expect(script).not.toContain('hbClientPorts {"ether2"');
        expect(script).toContain(':local hbFinalMgmtBridgePorts [/interface bridge port find where interface="ether2"]');
        expect(script).toContain('/interface bridge port add bridge="bridge" interface="ether2" comment="defconf"');
        expect(script).toContain('HB check: admin management port');
        expect(script).toContain('[/ip route get $hbFinalRouteId disabled] = false and [/ip route get $hbFinalRouteId active] = true');
        expect(script).not.toContain('dst-address="0.0.0.0/0" and disabled=no and active=yes');
        expect(balanced(script)).toBe(true);
    });

    test('accepts a verified blank-comment poller and restores its ownership comment', () => {
        const script = rb3011.generateRb3011ProvisionScript({
            ...base,
            credentials: { ...base.credentials, pollToken: 'poll-token-test' }
        });
        expect(script).toContain(':local hbExistingPoll [/system scheduler find where name="hotbando-poll"]');
        expect(script).toContain('[:find $hbPollEvent $hbPollIdentity]');
        expect(script).toContain('[:find $hbPollEvent $hbPollCredential]');
        expect(script).toContain('/system scheduler set $hbExistingPoll comment="HotBando poll v3"');
        expect(script).toContain('hotbando-poll exists without verified HotBando ownership');
        expect(balanced(script)).toBe(true);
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
