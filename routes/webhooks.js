const express = require('express');
const router = express.Router();
const webhookCtrl = require('../controllers/clickpesaWebhookController');
const { rateLimit } = require('../middleware/security');

// Rate limit for webhooks
const webhookRateLimit = rateLimit({
  windowMs: parseInt(process.env.CLICKPESA_WEBHOOK_RATE_LIMIT_WINDOW_MS || '60000'),
  max: parseInt(process.env.CLICKPESA_WEBHOOK_RATE_LIMIT_MAX || '60'),
});

// Raw body parser for signature verification
router.post('/clickpesa', webhookRateLimit, webhookCtrl.handleWebhook);

module.exports = router;
