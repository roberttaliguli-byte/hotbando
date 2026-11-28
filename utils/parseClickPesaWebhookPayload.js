'use strict';

function parseClickPesaWebhookPayload(body) {
  if (Buffer.isBuffer(body)) return JSON.parse(body.toString('utf8'));
  if (typeof body === 'string') return JSON.parse(body);
  if (body && typeof body === 'object') return body;
  throw new Error('ClickPesa webhook body is empty or invalid');
}

module.exports = { parseClickPesaWebhookPayload };
