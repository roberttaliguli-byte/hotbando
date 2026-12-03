const fs = require('fs');
const path = require('path');

describe('HotBando FreeRADIUS authentication site', () => {
    const site = fs.readFileSync(
        path.join(__dirname, '..', 'freeradius', 'sites-available', 'hotbando'),
        'utf8'
    );

    test('handles the forced Auth-Type Accept used for entitled MAC logins', () => {
        expect(site).toMatch(/authenticate\s*\{[\s\S]*?Auth-Type\s+Accept\s*\{\s*ok\s*\}/);
    });

    test('retains the PAP handler used for customer phone/password logins', () => {
        expect(site).toMatch(/Auth-Type\s+PAP\s*\{\s*perl\s*\}/);
    });

    test('runs entitlement authorization before authentication and rejects failed lookups', () => {
        expect(site).toMatch(/authorize\s*\{\s*preprocess\s+perl\s+if\s*\(!ok\)\s*\{\s*reject\s*\}/);
    });
});
