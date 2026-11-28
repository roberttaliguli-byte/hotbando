// Regression tests for router detection: a real RouterOS box must stay
// visible even when the default credentials are wrong, and registered
// routers behind the WireGuard tunnel must appear in scan results.

jest.mock('../config/database', () => ({
    execute: jest.fn(async () => [[]]),
    query: jest.fn(async () => [[]])
}));
jest.mock('node-routeros', () => ({ RouterOSAPI: jest.fn() }));

const db = require('../config/database');
const { RouterOSAPI } = require('node-routeros');
const detector = require('../utils/mikrotikDetector');

afterEach(() => {
    jest.restoreAllMocks();
    RouterOSAPI.mockReset();
    db.execute.mockReset();
    db.execute.mockResolvedValue([[]]);
});

describe('probeMikrotik', () => {
    test('uses only explicitly supplied credentials on api-ssl (8729)', async () => {
        jest.spyOn(detector, 'verifyMikrotik').mockImplementation(async (ip, port, user, password) => {
            if (port === 8729 && password === 'explicit-password') {
                return { isMikrotik: true, identity: 'Site-A', model: 'hAP', firmware: '7.15' };
            }
            return { isMikrotik: true, authFailed: true };
        });

        const result = await detector.probeMikrotik('10.7.0.9', 'router-admin', 'explicit-password');

        expect(result.isMikrotik).toBe(true);
        expect(result.authFailed).toBeUndefined();
        expect(result.port).toBe(8729);
        expect(result.credentialsFound).toBe(true);
        expect(result.identity).toBe('Site-A');
        expect(result.password).toBeUndefined();
        expect(detector.verifyMikrotik).toHaveBeenCalledTimes(2);
    });

    test('reports missing credentials without opening a connection', async () => {
        const result = await detector.probeMikrotik('192.168.88.1');

        expect(result).toEqual({ isMikrotik: false, credentialsRequired: true });
        expect(RouterOSAPI).not.toHaveBeenCalled();
    });

    test('reports invalid supplied credentials without trying defaults', async () => {
        RouterOSAPI.mockImplementation(() => ({
            connect: jest.fn().mockRejectedValue(new Error('invalid user or password')),
            close: jest.fn()
        }));

        const result = await detector.verifyMikrotik('192.168.88.1', 8728, 'operator', 'wrong-password');

        expect(result.isMikrotik).toBe(true);
        expect(result.authFailed).toBe(true);
        expect(RouterOSAPI).toHaveBeenCalledTimes(1);
    });

    test('API-SSL probing requires certificate verification', async () => {
        const connection = {
            connect: jest.fn().mockResolvedValue(undefined),
            write: jest.fn(async (path) => path === '/system/identity/print'
                ? [{ name: 'Site-A' }]
                : [{ 'board-name': 'hAP', version: '7.15', uptime: '1d' }]),
            close: jest.fn()
        };
        RouterOSAPI.mockImplementation(() => connection);

        const result = await detector.verifyMikrotik('10.7.0.9', 8729, 'router-admin', 'provided-password');

        expect(result.isMikrotik).toBe(true);
        expect(RouterOSAPI).toHaveBeenCalledWith(expect.objectContaining({
            port: 8729,
            tls: { rejectUnauthorized: true }
        }));
    });

    test('does not accept an untrusted API-SSL certificate', async () => {
        const connection = {
            connect: jest.fn().mockRejectedValue(new Error('self signed certificate')),
            close: jest.fn()
        };
        RouterOSAPI.mockImplementation(() => connection);

        const result = await detector.verifyMikrotik('10.7.0.9', 8729, 'router-admin', 'provided-password');

        expect(result).toEqual({ isMikrotik: false });
        expect(connection.close).toHaveBeenCalled();
        expect(RouterOSAPI).toHaveBeenCalledWith(expect.objectContaining({ tls: { rejectUnauthorized: true } }));
    });
});

describe('enrichDeviceInfo', () => {
    test('does not probe an unregistered candidate with guessed credentials', async () => {
        const probe = jest.spyOn(detector, 'probeMikrotik');

        const devices = await detector.enrichDeviceInfo([
            { ip: '192.168.88.1', mac: '4c:5e:0c:00:00:01', source: 'arp', confidence: 'low', isMikrotik: false }
        ]);

        expect(devices).toHaveLength(1);
        expect(devices[0].isMikrotik).toBe(false);
        expect(devices[0].candidate).toBe(true);
        expect(devices[0].needsCredentials).toBe(true);
        expect(probe).not.toHaveBeenCalled();
    });

    test('keeps unverified candidates visible for manual credential entry', async () => {
        const devices = await detector.enrichDeviceInfo([
            { ip: '192.168.88.20', source: 'port-scan', confidence: 'high', isMikrotik: false }
        ]);

        expect(devices).toHaveLength(1);
        expect(devices[0]).toEqual(expect.objectContaining({ candidate: true, needsCredentials: true }));
    });
});

describe('getTunnelDevices', () => {
    test('lists registered tunnel routers even when the API port is closed', async () => {
        db.execute.mockResolvedValueOnce([[
            { router_id: 'RT-001', router_name: 'Site A', wireguard_ip: '10.7.0.9', model: 'hAP', firmware_version: '7.15' }
        ]]);
        jest.spyOn(detector, 'tcpOpen').mockResolvedValue(false);

        const devices = await detector.getTunnelDevices();

        expect(devices).toHaveLength(1);
        expect(devices[0]).toEqual(expect.objectContaining({
            ip: '10.7.0.9',
            source: 'tunnel',
            identity: 'Site A',
            inDatabase: true,
            isMikrotik: false,
            candidate: true,
            needsCredentials: true
        }));
    });
});
