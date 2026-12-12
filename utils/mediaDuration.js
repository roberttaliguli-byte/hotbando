const fs = require('fs');
const path = require('path');

const PUBLIC_UPLOADS_DIR = path.resolve(__dirname, '..', 'public', 'uploads');

function resolveLocalAdVideoPath(videoUrl) {
    const raw = String(videoUrl || '').trim();
    if (!raw.startsWith('/uploads/')) return null;
    const relative = raw.replace(/^\/uploads\//, '');
    if (!relative || relative.includes('\0')) return null;
    const resolved = path.resolve(PUBLIC_UPLOADS_DIR, relative);
    if (resolved !== PUBLIC_UPLOADS_DIR && !resolved.startsWith(PUBLIC_UPLOADS_DIR + path.sep)) {
        return null;
    }
    return resolved;
}

function parseMvhdDurationFromBuffer(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 28) return null;
    let offset = 0;
    while (offset !== -1 && offset < buf.length) {
        const idx = buf.indexOf('mvhd', offset, 'ascii');
        if (idx === -1) return null;
        // FullBox starts at idx - 4 (size: uint32BE, type: 'mvhd', version: uint8, flags: 3 bytes).
        if (idx >= 4) {
            const boxSize = buf.readUInt32BE(idx - 4);
            const version = buf[idx + 4];
            if (boxSize >= 32) {
                if (version === 0 && idx + 24 <= buf.length) {
                    const timescale = buf.readUInt32BE(idx + 16);
                    const duration = buf.readUInt32BE(idx + 20);
                    if (timescale > 0 && duration > 0) {
                        const seconds = Math.round(duration / timescale);
                        if (seconds > 0 && seconds <= 86400) return seconds;
                    }
                } else if (version === 1 && idx + 36 <= buf.length) {
                    const timescale = buf.readUInt32BE(idx + 24);
                    const duration = Number(buf.readBigUInt64BE(idx + 28));
                    if (timescale > 0 && Number.isFinite(duration) && duration > 0) {
                        const seconds = Math.round(duration / timescale);
                        if (seconds > 0 && seconds <= 86400) return seconds;
                    }
                }
            }
        }
        offset = idx + 4;
    }
    return null;
}

function getMp4DurationSeconds(filePath) {
    if (!filePath || typeof filePath !== 'string') return null;
    let fd = null;
    try {
        const stat = fs.statSync(filePath);
        if (!stat.isFile() || stat.size < 32) return null;
        fd = fs.openSync(filePath, 'r');
        const chunkBytes = Math.min(stat.size, 512 * 1024);
        const head = Buffer.allocUnsafe(chunkBytes);
        const headRead = fs.readSync(fd, head, 0, chunkBytes, 0);
        const fromHead = parseMvhdDurationFromBuffer(head.subarray(0, headRead));
        if (fromHead) return fromHead;

        if (stat.size > chunkBytes) {
            const tailStart = Math.max(0, stat.size - chunkBytes);
            const tailLen = stat.size - tailStart;
            const tail = Buffer.allocUnsafe(tailLen);
            const tailRead = fs.readSync(fd, tail, 0, tailLen, tailStart);
            const fromTail = parseMvhdDurationFromBuffer(tail.subarray(0, tailRead));
            if (fromTail) return fromTail;
        }
        return null;
    } catch (_) {
        return null;
    } finally {
        if (fd !== null) {
            try { fs.closeSync(fd); } catch (_) {}
        }
    }
}

/**
 * Reconcile an ad's configured duration with the actual local video file duration
 * so customers who watch 100% of a shorter video are never rejected by an
 * overestimated default duration.
 */
function resolveEffectiveAdDuration(ad) {
    const declared = Math.max(1, parseInt(ad?.duration, 10) || 30);
    const localPath = resolveLocalAdVideoPath(ad?.video_url);
    const actual = localPath ? getMp4DurationSeconds(localPath) : null;
    const effective = actual && actual > 0 ? Math.min(declared, actual) : declared;
    return {
        declaredDuration: declared,
        actualDuration: actual,
        effectiveDuration: effective
    };
}

module.exports = {
    getMp4DurationSeconds,
    parseMvhdDurationFromBuffer,
    resolveLocalAdVideoPath,
    resolveEffectiveAdDuration
};
