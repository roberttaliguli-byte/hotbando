const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

describe('FreeRADIUS WireGuard source restrictions', () => {
    test('client subnet is generated from the application WG_NETWORK in both Compose variants', () => {
        const clients = fs.readFileSync(path.join(root, 'freeradius/clients.conf'), 'utf8');
        const entrypoint = fs.readFileSync(path.join(root, 'freeradius/docker-entrypoint.sh'), 'utf8');
        expect(clients).toContain('ipaddr = @@WG_NETWORK@@');
        expect(entrypoint).toContain('s|@@WG_NETWORK@@|${WG_NETWORK:-10.60.0.0/24}|g');
        expect(entrypoint).toContain('$5 < 8 || $5 > 30');
        expect(entrypoint).toContain('between /8 and /30');
        for (const composeFile of ['docker-compose.yml', 'docker-compose.prod.yml']) {
            const text = fs.readFileSync(path.join(root, composeFile), 'utf8');
            const radiusService = text.match(/  freeradius:\n([\s\S]*?)(?=\n  [A-Za-z0-9_-]+:\n|$)/)?.[1] || '';
            expect(radiusService).toContain('WG_NETWORK=${WG_NETWORK:-10.60.0.0/24}');
        }
    });

    test.each(['docker-compose.yml', 'docker-compose.prod.yml'])('%s does not publish the app port and binds RADIUS only to the hub address', file => {
        const text = fs.readFileSync(path.join(root, file), 'utf8');
        const appService = text.match(/  app:\n([\s\S]*?)(?=\n  [A-Za-z0-9_-]+:\n|$)/)?.[1] || '';
        const radiusService = text.match(/  freeradius:\n([\s\S]*?)(?=\n  [A-Za-z0-9_-]+:\n|$)/)?.[1] || '';
        expect(appService).toContain('expose:');
        expect(appService).not.toMatch(/-\s*["']?3000:3000/);
        expect(radiusService).toContain('${WG_SERVER_IP:-10.60.0.1}:1812:1812/udp');
        expect(radiusService).toContain('${WG_SERVER_IP:-10.60.0.1}:1813:1813/udp');
        expect(radiusService).not.toMatch(/-\s*["']?181[23]:181[23]\/udp/);
    });

    test('wildcard default MikroTik client is absent; no router source is accepted globally', () => {
        const legacy = fs.readFileSync(path.join(root, 'freeradius/mikrotik.secret'), 'utf8');
        expect(legacy).not.toMatch(/ipaddr\s*=\s*0\.0\.0\.0\/0/);
        expect(legacy).not.toMatch(/secret\s*=/);
        const clients = fs.readFileSync(path.join(root, 'freeradius/clients.conf'), 'utf8');
        expect(clients).toContain('client wireguard-routers');
        expect(clients).not.toMatch(/ipaddr\s*=\s*0\.0\.0\.0\/0/);
    });
});
