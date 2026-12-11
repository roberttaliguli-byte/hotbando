const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const repo = path.join(__dirname, '..');
const watcher = path.join(repo, 'scripts', 'hotbando-wg-apply');
const BASH = ['/bin/bash'].find(p => fs.existsSync(p));
const KEY = 'PUBKEY5CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC=';
const CONF = '# WireGuard hub\n[Interface]\nListenPort = 51820\nPrivateKey = <NEVER-PRINTED>\n\n';

function writeStub(binDir, name, body) {
    const file = path.join(binDir, name);
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

function createHarness(opts = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-wg-own-'));
    const confDir = path.join(dir, 'etc', 'wireguard');
    const peersDir = path.join(confDir, 'hotbando-peers');
    const binDir = path.join(dir, 'bin');
    const runDir = path.join(dir, 'run');
    fs.mkdirSync(confDir, { recursive: true });
    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync(runDir, { recursive: true });
    if (opts.createPeersDir !== false) {
        fs.mkdirSync(peersDir, { recursive: true, mode: opts.peersMode ?? 0o700 });
    }
    fs.writeFileSync(path.join(confDir, 'wg0.conf'), CONF, 'utf8');

    writeStub(binDir, 'flock', 'exit 0');
    writeStub(binDir, 'ip', 'exit 0');
    writeStub(binDir, 'wg-quick', 'exit 0');
    writeStub(binDir, 'wg', [
        'case "$3" in',
        '  allowed-ips) : ;;',
        '  peers) : ;;',
        '  listen-port) echo "51820" ;;',
        '  public-key) echo "SERVERKEYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" ;;',
        '  latest-handshakes) : ;;',
        '  *) if [ "$1" = "syncconf" ]; then exit "${HB_SYNC_RC:-0}"; fi ;;',
        'esac',
        'exit 0'
    ].join('\n'));
    if (opts.chownStub) writeStub(binDir, 'chown', opts.chownStub);
    if (opts.chmodStub) writeStub(binDir, 'chmod', opts.chmodStub);
    if (opts.statStub) writeStub(binDir, 'stat', opts.statStub);

    return { dir, confDir, peersDir, binDir };
}

function runWatcher(fx, extraEnv = {}) {
    return spawnSync(BASH, [watcher], {
        cwd: repo,
        encoding: 'utf8',
        env: {
            ...process.env,
            HB_WG_PREFIX: fx.dir,
            PATH: `${fx.binDir}:${process.env.PATH}`,
            ...extraEnv
        }
    });
}

(BASH ? describe : describe.skip)('WireGuard watcher ownership, type validation, and peer recovery', () => {
    test('missing peers directory is created and succeeds', () => {
        const fx = createHarness({ createPeersDir: false });
        try {
            const res = runWatcher(fx);
            expect(res.status).toBe(0);
            expect(fs.statSync(fx.peersDir).isDirectory()).toBe(true);
            expect(fs.statSync(fx.peersDir).mode & 0o777).toBe(0o700);
        } finally {
            fs.rmSync(fx.dir, { recursive: true, force: true });
        }
    });

    test('existing correctly owned directory succeeds without re-chowning', () => {
        const uid = String(process.getuid());
        const gid = String(process.getgid());
        const fx = createHarness({
            chownStub: 'echo "unexpected chown" >&2; exit 99'
        });
        try {
            const res = runWatcher(fx, {
                HOTBANDO_WG_APP_UID: uid,
                HOTBANDO_WG_APP_GID: gid,
                HOTBANDO_WG_ENFORCE_OWNER: '1'
            });
            expect(res.status).toBe(0);
            expect(res.stderr).not.toContain('unexpected chown');
        } finally {
            fs.rmSync(fx.dir, { recursive: true, force: true });
        }
    });

    test('existing incorrectly owned directory recovers ownership when enforced', () => {
        const marker = path.join(os.tmpdir(), `hb-chown-${process.pid}-${Date.now()}`);
        const fx = createHarness({
            statStub: 'if [ "$2" = "%u:%g" ]; then echo "0:0"; else /usr/bin/stat "$@"; fi',
            chownStub: `printf '%s %s\\n' "$1" "$2" > "${marker}"; exit 0`
        });
        try {
            const res = runWatcher(fx, {
                HOTBANDO_WG_APP_UID: '1001',
                HOTBANDO_WG_APP_GID: '1001',
                HOTBANDO_WG_ENFORCE_OWNER: '1'
            });
            expect(res.status).toBe(0);
            expect(fs.readFileSync(marker, 'utf8')).toContain(`1001:1001 ${fx.peersDir}`);
        } finally {
            fs.rmSync(marker, { force: true });
            fs.rmSync(fx.dir, { recursive: true, force: true });
        }
    });

    test('wrong file type at peer directory or status path fails closed', () => {
        const fx = createHarness({ createPeersDir: false });
        try {
            fs.writeFileSync(fx.peersDir, 'not-a-directory', 'utf8');
            const res = runWatcher(fx);
            expect(res.status).toBe(3);
            expect(res.stderr).toContain('not a directory');
        } finally {
            fs.rmSync(fx.dir, { recursive: true, force: true });
        }
    });

    test('permission failure during ownership/mode recovery returns exit 3', () => {
        const fx = createHarness({
            statStub: 'if [ "$2" = "%u:%g" ]; then echo "0:0"; else /usr/bin/stat "$@"; fi',
            chownStub: 'exit 1'
        });
        try {
            const res = runWatcher(fx, {
                HOTBANDO_WG_APP_UID: '1001',
                HOTBANDO_WG_APP_GID: '1001',
                HOTBANDO_WG_ENFORCE_OWNER: '1'
            });
            expect(res.status).toBe(3);
            expect(res.stderr).toContain('cannot set ownership 1001:1001');
        } finally {
            fs.rmSync(fx.dir, { recursive: true, force: true });
        }
    });

    test('successful peer request updates wg0.conf, consumes .apply, and writes regular status file', () => {
        const fx = createHarness();
        try {
            fs.writeFileSync(path.join(fx.peersDir, '10.60.0.2.peer'), `HB-TEST\t10.60.0.2\t${KEY}\t\n`, 'utf8');
            fs.writeFileSync(path.join(fx.peersDir, '.apply'), '1', 'utf8');
            const res = runWatcher(fx);
            expect(res.status).toBe(0);
            const updatedConf = fs.readFileSync(path.join(fx.confDir, 'wg0.conf'), 'utf8');
            expect(updatedConf).toContain(`PublicKey = ${KEY}`);
            expect(updatedConf).toContain('AllowedIPs = 10.60.0.2/32');
            expect(fs.existsSync(path.join(fx.peersDir, '.apply'))).toBe(false);
            const status = JSON.parse(fs.readFileSync(path.join(fx.confDir, '.wg-status-result'), 'utf8'));
            expect(status.running).toBe(true);
            expect(status.applyError).toBe('');
        } finally {
            fs.rmSync(fx.dir, { recursive: true, force: true });
        }
    });

    test('malformed peer descriptor is warned/ignored and failed syncconf rolls back', () => {
        const fx = createHarness();
        try {
            fs.writeFileSync(path.join(fx.peersDir, 'bad.peer'), 'HB-BAD\tnot-an-ip\tbad key\n', 'utf8');
            fs.writeFileSync(path.join(fx.peersDir, '10.60.0.2.peer'), `HB-GOOD\t10.60.0.2\t${KEY}\t\n`, 'utf8');
            fs.writeFileSync(path.join(fx.peersDir, '.apply'), '1', 'utf8');
            const res = runWatcher(fx, { HB_SYNC_RC: '1' });
            expect(res.status).toBe(4);
            expect(res.stderr).toMatch(/ignoring peer descriptor with (?:invalid|unparseable) IP bad\.peer/);
            expect(fs.readFileSync(path.join(fx.confDir, 'wg0.conf'), 'utf8')).toBe(CONF);
            const status = JSON.parse(fs.readFileSync(path.join(fx.confDir, '.wg-status-result'), 'utf8'));
            expect(status.applyError).toMatch(/WG_SYNC.*FAILED/);
        } finally {
            fs.rmSync(fx.dir, { recursive: true, force: true });
        }
    });
});
