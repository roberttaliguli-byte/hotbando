const fs = require('fs');
const os = require('os');
const path = require('path');
const {
    parseMvhdDurationFromBuffer,
    getMp4DurationSeconds,
    resolveEffectiveAdDuration
} = require('../utils/mediaDuration');

describe('utils/mediaDuration', () => {
    function buildSyntheticMvhd({ version = 0, timescale = 1000, duration = 18000 } = {}) {
        const size = version === 1 ? 44 : 32;
        const buf = Buffer.alloc(size + 16);
        // Put ftyp prefix then mvhd box
        buf.write('ftypisom', 4, 'ascii');
        const boxStart = 12;
        buf.writeUInt32BE(size, boxStart);
        buf.write('mvhd', boxStart + 4, 'ascii');
        buf[boxStart + 8] = version;
        if (version === 1) {
            buf.writeUInt32BE(timescale, boxStart + 28);
            buf.writeBigUInt64BE(BigInt(duration), boxStart + 32);
        } else {
            buf.writeUInt32BE(timescale, boxStart + 20);
            buf.writeUInt32BE(duration, boxStart + 24);
        }
        return buf;
    }

    test('parses mvhd version 0 and version 1 durations', () => {
        expect(parseMvhdDurationFromBuffer(buildSyntheticMvhd({ version: 0, timescale: 1000, duration: 17867 }))).toBe(18);
        expect(parseMvhdDurationFromBuffer(buildSyntheticMvhd({ version: 1, timescale: 600, duration: 15000 }))).toBe(25);
        expect(parseMvhdDurationFromBuffer(Buffer.from('not an mp4 file'))).toBeNull();
    });

    test('reads MP4 duration from disk without buffering entire file', () => {
        const tmpFile = path.join(os.tmpdir(), `hb-mvhd-${Date.now()}.mp4`);
        fs.writeFileSync(tmpFile, buildSyntheticMvhd({ version: 0, timescale: 1000, duration: 17867 }));
        try {
            expect(getMp4DurationSeconds(tmpFile)).toBe(18);
        } finally {
            fs.unlinkSync(tmpFile);
        }
    });

    test('clamps effective duration when configured duration exceeds actual local MP4 length', () => {
        const adsDir = path.resolve(__dirname, '..', 'public', 'uploads', 'ads');
        fs.mkdirSync(adsDir, { recursive: true });
        const fileName = `test-ad-${Date.now()}.mp4`;
        const fullPath = path.join(adsDir, fileName);
        fs.writeFileSync(fullPath, buildSyntheticMvhd({ version: 0, timescale: 1000, duration: 17867 }));
        try {
            const res = resolveEffectiveAdDuration({
                duration: 30,
                video_url: `/uploads/ads/${fileName}`
            });
            expect(res.declaredDuration).toBe(30);
            expect(res.actualDuration).toBe(18);
            expect(res.effectiveDuration).toBe(18);

            const shorterAdminReq = resolveEffectiveAdDuration({
                duration: 10,
                video_url: `/uploads/ads/${fileName}`
            });
            expect(shorterAdminReq.effectiveDuration).toBe(10);
        } finally {
            fs.unlinkSync(fullPath);
        }
    });

    test('rejects path traversal in video_url', () => {
        const res = resolveEffectiveAdDuration({
            duration: 30,
            video_url: '/uploads/ads/../../package.json'
        });
        expect(res.actualDuration).toBeNull();
        expect(res.effectiveDuration).toBe(30);
    });
});
