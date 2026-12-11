const CLICKPESA_WEBHOOK_PATHS = new Set([
    '/api/webhooks/clickpesa',
    '/api/clickpesa/webhook'
]);

/** Capture the exact JSON bytes before Express parses/mutates req.body. */
function captureClickPesaRawBody(req, res, buffer) {
    const pathname = String(req.originalUrl || req.url || '').split('?', 1)[0];
    if (CLICKPESA_WEBHOOK_PATHS.has(pathname)) {
        const maxBytes = Number(process.env.CLICKPESA_WEBHOOK_MAX_BODY_BYTES || 1024 * 1024);
        if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || buffer.length > maxBytes) {
            const error = new Error('ClickPesa webhook body exceeds configured limit');
            error.status = 413;
            throw error;
        }
        req.rawBody = Buffer.from(buffer);
    }
}

module.exports = { captureClickPesaRawBody, CLICKPESA_WEBHOOK_PATHS };
