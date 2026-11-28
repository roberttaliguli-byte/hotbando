jest.mock('node-routeros', () => ({ RouterOSAPI: jest.fn() }));

const { RouterOSAPI } = require('node-routeros');
const { buildRouterOSOptions, connectRouterOS } = require('../utils/routerOSConnection');
const fs = require('fs');
const path = require('path');

describe('shared RouterOS API connection security', () => {
  afterEach(() => RouterOSAPI.mockReset());

  test('requires an explicit username and password', () => {
    expect(() => buildRouterOSOptions({ host: 'router.local', port: 8728 })).toThrow('Router username is required');
    expect(() => buildRouterOSOptions({ host: 'router.local', port: 8728, user: 'operator', password: '' }))
      .toThrow('Router password is required');
    expect(RouterOSAPI).not.toHaveBeenCalled();
  });

  test('uses the supplied credentials without substitution', async () => {
    const conn = { connect: jest.fn().mockResolvedValue(), close: jest.fn() };
    RouterOSAPI.mockImplementation(() => conn);

    await connectRouterOS({ host: 'router.local', port: 8728, user: 'site-operator', password: 'site-secret' });

    expect(RouterOSAPI).toHaveBeenCalledWith(expect.objectContaining({
      host: 'router.local', user: 'site-operator', password: 'site-secret', port: 8728
    }));
    expect(conn.connect).toHaveBeenCalledTimes(1);
  });

  test('requires trusted certificates for RouterOS API-SSL and closes on rejection', async () => {
    const conn = { connect: jest.fn().mockRejectedValue(new Error('self signed certificate')), close: jest.fn() };
    RouterOSAPI.mockImplementation(() => conn);

    await expect(connectRouterOS({
      host: 'router.local', port: 8729, user: 'site-operator', password: 'site-secret'
    })).rejects.toThrow('self signed certificate');

    expect(RouterOSAPI).toHaveBeenCalledWith(expect.objectContaining({
      tls: { rejectUnauthorized: true }
    }));
    expect(conn.close).toHaveBeenCalledTimes(1);
  });

  test('detector, management, provisioning and collector share the secure connector', () => {
    for (const relative of [
      '../utils/mikrotikDetector.js', '../utils/mikrotik.js',
      '../routes/mikrotikSetup.js', '../collector/server.js'
    ]) {
      const source = fs.readFileSync(path.join(__dirname, relative), 'utf8');
      expect(source).toContain('routerOSConnection');
    }
    const collector = fs.readFileSync(path.join(__dirname, '../collector/server.js'), 'utf8');
    expect(collector).not.toContain("COLLECTOR_API_USER || 'admin'");
    expect(collector).not.toContain('rejectUnauthorized: false');
  });
});
