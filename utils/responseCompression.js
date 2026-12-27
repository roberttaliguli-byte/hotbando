'use strict';

const zlib = require('zlib');

const COMPRESSIBLE_RE = /^(?:text\/(?:html|css|plain|xml|javascript)|application\/(?:javascript|x-javascript|json)|image\/svg\+xml)/i;
const SKIP_PATH_RE = /\.(?:mp4|webm|ogg|mp3|png|jpe?g|gif|webp|ico|woff2?|ttf|eot|pdf)$/i;
const MAX_BUFFER_BYTES = 2 * 1024 * 1024;
const STATIC_CACHE_RE = /^\/(?:assets|vendor)\//;
const gzipCache = new Map();

function staticCacheHeaders(res, filePath) {
    const normalized = String(filePath || '').replace(/\\/g, '/');
    if (normalized.endsWith('/sw.js') || normalized.endsWith('/manifest.json')) {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        return;
    }
    if (normalized.includes('/assets/')) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        return;
    }
    if (/\/(?:vendor|fonts|webfonts|icons)\//.test(normalized) || /\/(?:logo|hot-bando-logo)\.png$/.test(normalized)) {
        res.setHeader('Cache-Control', 'public, max-age=604800');
    }
}

function gzipMiddleware(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const accept = String(req.headers['accept-encoding'] || '');
    if (!/\bgzip\b/i.test(accept)) return next();
    if (req.headers.range || SKIP_PATH_RE.test(req.path || '')) return next();

    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    const origWriteHead = res.writeHead.bind(res);
    let mode = null; // 'passthrough' | 'gzip'
    const chunks = [];
    let totalBytes = 0;

    function decideMode() {
        if (mode !== null) return mode;
        const ct = String(res.getHeader('content-type') || '');
        const enc = res.getHeader('content-encoding');
        const knownLen = Number(res.getHeader('content-length'));
        if (
            res.statusCode !== 200 ||
            req.method === 'HEAD' ||
            enc ||
            !COMPRESSIBLE_RE.test(ct) ||
            (Number.isFinite(knownLen) && knownLen < 1024)
        ) {
            mode = 'passthrough';
            return mode;
        }
        mode = 'gzip';
        return mode;
    }

    function applyGzipHeaders() {
        if (res.headersSent) return;
        res.removeHeader('content-length');
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
    }

    res.writeHead = function wrappedWriteHead(...args) {
        if (typeof args[1] === 'string' && args[2] && typeof args[2] === 'object') {
            for (const [k, v] of Object.entries(args[2])) res.setHeader(k, v);
            args = [args[0], args[1]];
        } else if (args[1] && typeof args[1] === 'object') {
            for (const [k, v] of Object.entries(args[1])) res.setHeader(k, v);
            args = [args[0]];
        }
        res.statusCode = args[0] || res.statusCode;
        if (decideMode() === 'gzip') {
            applyGzipHeaders();
        }
        return origWriteHead.apply(res, args);
    };

    res.write = function wrappedWrite(chunk, encoding, cb) {
        if (decideMode() !== 'gzip') {
            return origWrite(chunk, encoding, cb);
        }
        if (chunk) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === 'string' ? encoding : undefined);
            totalBytes += buf.length;
            if (!res.headersSent && totalBytes > MAX_BUFFER_BYTES) {
                mode = 'passthrough';
                for (const prev of chunks) origWrite(prev);
                chunks.length = 0;
                return origWrite(buf, undefined, cb);
            }
            chunks.push(buf);
        }
        if (typeof encoding === 'function') encoding();
        else if (typeof cb === 'function') cb();
        return true;
    };

    res.end = function wrappedEnd(chunk, encoding, cb) {
        if (typeof chunk === 'function') {
            cb = chunk;
            chunk = null;
            encoding = undefined;
        } else if (typeof encoding === 'function') {
            cb = encoding;
            encoding = undefined;
        }
        if (decideMode() !== 'gzip') {
            if (chunks.length) {
                for (const prev of chunks) origWrite(prev);
                chunks.length = 0;
            }
            return origEnd(chunk, encoding, cb);
        }
        if (chunk) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === 'string' ? encoding : undefined);
            totalBytes += buf.length;
            if (!res.headersSent && totalBytes > MAX_BUFFER_BYTES) {
                mode = 'passthrough';
                for (const prev of chunks) origWrite(prev);
                chunks.length = 0;
                return origEnd(buf, undefined, cb);
            }
            chunks.push(buf);
        }
        const raw = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
        chunks.length = 0;

        // Only skip gzip for tiny payloads when headers have NOT been committed yet
        const alreadySentGzipHeader = res.headersSent && String(res.getHeader('content-encoding') || '').toLowerCase() === 'gzip';
        if (!alreadySentGzipHeader && raw.length < 1024) {
            if (!res.headersSent) res.setHeader('Content-Length', raw.length);
            return origEnd(raw, undefined, cb);
        }

        const cacheKey = STATIC_CACHE_RE.test(req.path || '') ? `${req.path}:${raw.length}` : null;
        if (cacheKey && gzipCache.has(cacheKey)) {
            const gz = gzipCache.get(cacheKey);
            if (!res.headersSent) {
                applyGzipHeaders();
                res.setHeader('Content-Length', gz.length);
            }
            return origEnd(gz, undefined, cb);
        }
        zlib.gzip(raw, { level: 6 }, (err, gz) => {
            if (err || !gz || (!alreadySentGzipHeader && gz.length >= raw.length)) {
                if (alreadySentGzipHeader) {
                    // Must still send valid gzip payload if header already committed
                    const fallbackGz = zlib.gzipSync(raw, { level: 1 });
                    return origEnd(fallbackGz, undefined, cb);
                }
                if (!res.headersSent) res.setHeader('Content-Length', raw.length);
                return origEnd(raw, undefined, cb);
            }
            if (cacheKey) {
                if (gzipCache.size > 120) gzipCache.clear();
                gzipCache.set(cacheKey, gz);
            }
            if (!res.headersSent) {
                applyGzipHeaders();
                res.setHeader('Content-Length', gz.length);
            }
            return origEnd(gz, undefined, cb);
        });
    };

    return next();
}

module.exports = { gzipMiddleware, staticCacheHeaders };
