jest.mock('../middleware/authMiddleware', () => ({ adminAuth: (req, res, next) => next() }));
jest.mock('../config/database', () => ({ execute: jest.fn().mockResolvedValue([[]]) }));
jest.mock('../utils/mikrotikDetector', () => ({ verifyMikrotik: jest.fn().mockResolvedValue({ isMikrotik: false }) }));
jest.mock('../utils/mikrotik', () => ({}));
jest.mock('../utils/routerManager', () => ({ addRouter: jest.fn(), configureRouter: jest.fn() }));
jest.mock('../utils/wireguard', () => ({}));
jest.mock('../utils/collectorTunnel', () => ({ setupCollectorTunnel: jest.fn(), responseWaiters: new Map() }));

const express = require('express');
const request = require('supertest');
const detector = require('../utils/mikrotikDetector');
const routerManager = require('../utils/routerManager');
const app = express();
app.use(express.json());
app.use('/mikrotik-setup', require('../routes/mikrotikSetup'));
app.use('/auto-detect', require('../routes/autoDetect'));
app.use('/setup-wizard', require('../routes/setupWizard'));
app.use('/router-fleet', require('../routes/routerFleet'));

describe('authenticated router endpoints require explicit credentials', () => {
  beforeEach(() => {
    detector.verifyMikrotik.mockReset().mockResolvedValue({ isMikrotik: false });
    routerManager.addRouter.mockReset();
  });

  test.each([
    ['/mikrotik-setup/detect', { ip: '10.0.0.1' }],
    ['/auto-detect/verify', { ip: '10.0.0.1' }],
    ['/auto-detect/quick-setup', { ip: '10.0.0.1', serverIP: '203.0.113.1' }],
    ['/router-fleet/register', { routerID: 'RT-1', routerName: 'Site', host: '10.0.0.1' }]
  ])('%s rejects missing credentials', async (path, body) => {
    const response = await request(app).post(path).send(body);
    expect(response.status).toBe(400);
    expect(detector.verifyMikrotik).not.toHaveBeenCalled();
    expect(routerManager.addRouter).not.toHaveBeenCalled();
  });

  test('configure SSE endpoint rejects missing credentials before opening router connection', async () => {
    const response = await request(app).post('/mikrotik-setup/configure').send({ ip: '10.0.0.1' });
    expect(response.status).toBe(400);
  });

  test('setup wizard registration rejects missing credentials', async () => {
    const response = await request(app).post('/setup-wizard/execute/RT-1/1').send({ host: '10.0.0.1' });
    expect(response.status).toBe(200);
    expect(response.body.success).toBe(false);
    expect(routerManager.addRouter).not.toHaveBeenCalled();
  });

  test('valid explicit credentials reach the shared detector', async () => {
    const response = await request(app).post('/mikrotik-setup/detect').send({
      ip: '10.0.0.1', port: 8729, user: 'field-admin', password: 'entered-secret'
    });
    expect(response.status).toBe(200);
    expect(detector.verifyMikrotik).toHaveBeenCalledWith('10.0.0.1', 8729, 'field-admin', 'entered-secret');
  });
});
