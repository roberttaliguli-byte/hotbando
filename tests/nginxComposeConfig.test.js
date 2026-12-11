const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

describe('Nginx and Compose production port compatibility', () => {
    test.each(['docker-compose.yml', 'docker-compose.prod.yml'])('%s exposes Nginx on 80/443 and keeps app internal', file => {
        const compose = fs.readFileSync(path.join(root, file), 'utf8');
        const nginxService = compose.match(/  nginx:\n([\s\S]*?)(?=\n  [A-Za-z0-9_-]+:\n|$)/)?.[1] || '';
        const appService = compose.match(/  app:\n([\s\S]*?)(?=\n  [A-Za-z0-9_-]+:\n|$)/)?.[1] || '';
        expect(nginxService).toContain('"80:80"');
        expect(nginxService).toContain('"443:443"');
        expect(nginxService).not.toContain('8080:8080');
        expect(nginxService).not.toContain('8443:8443');
        expect(nginxService).toContain('./nginx:/etc/nginx/hotbando-templates:ro');
        expect(nginxService).toContain('./nginx/10-hotbando-nginx.sh:/docker-entrypoint.d/10-hotbando-nginx.sh:ro');
        expect(appService).toContain('expose:');
        expect(appService).not.toMatch(/-\s*["']?3000:3000/);
    });

    test('Nginx templates listen on 80 and 443 and proxy to app:3000', () => {
        const defaultConf = fs.readFileSync(path.join(root, 'nginx/default.conf'), 'utf8');
        const httpTpl = fs.readFileSync(path.join(root, 'nginx/http-only.conf.template'), 'utf8');
        const httpsTpl = fs.readFileSync(path.join(root, 'nginx/https.conf.template'), 'utf8');
        const entrypoint = fs.readFileSync(path.join(root, 'nginx/10-hotbando-nginx.sh'), 'utf8');
        expect(defaultConf).toContain('listen 80;');
        expect(defaultConf).toContain('proxy_pass http://app:3000;');
        expect(httpTpl).toContain('listen 80;');
        expect(httpTpl).toContain('proxy_pass http://app:3000;');
        expect(httpsTpl).toContain('listen 80;');
        expect(httpsTpl).toContain('listen 443 ssl;');
        expect(httpsTpl).toContain('proxy_pass http://app:3000;');
        expect(entrypoint).toContain('https.conf.template');
        expect(entrypoint).toContain('http-only.conf.template');
    });
});
