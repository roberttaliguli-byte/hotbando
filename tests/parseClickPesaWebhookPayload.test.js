const { parseClickPesaWebhookPayload } = require('../utils/parseClickPesaWebhookPayload');

test.each([
  ['buffer', Buffer.from('{"status":"SUCCESS"}')],
  ['string', '{"status":"SUCCESS"}'],
])('parses raw ClickPesa webhook %s bodies for the legacy route', (_kind, body) => {
  expect(parseClickPesaWebhookPayload(body)).toEqual({ status: 'SUCCESS' });
});

test('keeps already parsed JSON bodies unchanged', () => {
  const payload = { status: 'SUCCESS' };
  expect(parseClickPesaWebhookPayload(payload)).toBe(payload);
});

test('rejects malformed raw JSON', () => {
  expect(() => parseClickPesaWebhookPayload(Buffer.from('{'))).toThrow(SyntaxError);
});
