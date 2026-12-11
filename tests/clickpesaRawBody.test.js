process.env.CLICKPESA_WEBHOOK_SECRET = 'test-clickpesa-webhook-secret';
process.env.CLICKPESA_CHECKSUM_KEY = '';

jest.mock('../config/database', () => ({ execute: jest.fn(), getConnection: jest.fn() }));
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));

const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const { captureClickPesaRawBody } = require('../middleware/clickpesaRawBody');
const webhookRoutes = require('../routes/webhooks');
const clickpesa = require('../utils/clickpesa');
const { verifyWebhook } = require('../controllers/clickpesaWebhookController');

function signature(raw) {
    return crypto.createHmac('sha256', process.env.CLICKPESA_WEBHOOK_SECRET).update(raw).digest('hex');
}

const app = express();
app.use(express.json({ verify: captureClickPesaRawBody }));
app.use('/api/webhooks', webhookRoutes);

describe('ClickPesa exact request-byte HMAC verification', () => {
    test('valid signature verifies the exact body including whitespace', async () => {
        const raw = Buffer.from('{ "eventType" : "PAYMENT FAILED", "orderReference" : "ORDER-1" }');
        const payload = JSON.parse(raw.toString());
        await expect(verifyWebhook(payload, raw, signature(raw), 'PAYMENT FAILED', 'ORDER-1'))
            .resolves.toMatchObject({ orderReference: 'ORDER-1' });
    });

    test('JSON key order is covered by the signature bytes', async () => {
        const first = Buffer.from('{"eventType":"PAYMENT FAILED","orderReference":"ORDER-1"}');
        const reordered = Buffer.from('{"orderReference":"ORDER-1","eventType":"PAYMENT FAILED"}');
        await expect(verifyWebhook(JSON.parse(first), first, signature(first), 'PAYMENT FAILED', 'ORDER-1')).resolves.toBeDefined();
        await expect(verifyWebhook(JSON.parse(reordered), reordered, signature(first), 'PAYMENT FAILED', 'ORDER-1'))
            .rejects.toMatchObject({ statusCode: 401 });
        await expect(verifyWebhook(JSON.parse(reordered), reordered, signature(reordered), 'PAYMENT FAILED', 'ORDER-1')).resolves.toBeDefined();
    });

    test('changing body bytes after signing is rejected, even when parsed JSON is equivalent', async () => {
        const signed = Buffer.from('{"eventType":"PAYMENT FAILED","orderReference":"ORDER-1"}');
        const changed = Buffer.from('{ "eventType": "PAYMENT FAILED", "orderReference": "ORDER-1" }');
        await expect(verifyWebhook(JSON.parse(changed), changed, signature(signed), 'PAYMENT FAILED', 'ORDER-1'))
            .rejects.toMatchObject({ statusCode: 401 });
    });

    test('mounted webhook route captures exact raw bytes and rejects signature for altered body', async () => {
        const signed = Buffer.from('{"eventType":"PAYMENT FAILED","orderReference":"ORDER-1"}');
        const changed = '{ "eventType": "PAYMENT FAILED", "orderReference": "ORDER-1" }';
        let observed;
        const originalVerify = clickpesa.verifyClickPesaWebhookSignature;
        jest.spyOn(clickpesa, 'verifyClickPesaWebhookSignature').mockImplementation((rawBody, value) => {
            observed = Buffer.from(rawBody);
            return originalVerify(rawBody, value);
        });
        const response = await request(app)
            .post('/api/webhooks/clickpesa')
            .set('Content-Type', 'application/json')
            .set('x-clickpesa-signature', signature(signed))
            .send(changed);
        expect(response.status).toBe(401);
        expect(observed.equals(Buffer.from(changed))).toBe(true);
        expect(observed.equals(signed)).toBe(false);
        clickpesa.verifyClickPesaWebhookSignature.mockRestore();
    });

    test('malformed JSON is rejected before webhook processing', async () => {
        const response = await request(app)
            .post('/api/webhooks/clickpesa')
            .set('Content-Type', 'application/json')
            .send('{"eventType":');
        expect(response.status).toBe(400);
    });
});
