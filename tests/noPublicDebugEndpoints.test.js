const fs = require('fs');
const path = require('path');

describe('production entry point debug endpoint exposure', () => {
    const entry = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');

    test.each([
        ['/debug-register', 'POST'],
        ['/debug-simple-login', 'POST'],
        ['/debug-stanslaus', 'GET'],
        ['/debug-test-password', 'GET']
    ])('does not mount %s as a public %s endpoint', (route, method) => {
        const escaped = route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        expect(entry).not.toMatch(new RegExp(`app\\.${method.toLowerCase()}\\(['\"]${escaped}['\"]`));
    });
});
