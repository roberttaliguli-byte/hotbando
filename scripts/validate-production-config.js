#!/usr/bin/env node
'use strict';

// Safe production preflight: prints variable names and PASS/FAIL reasons only.
// It never prints the supplied values, including public WireGuard key text.
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

function ipv4ToNumber(value) {
    const parts = String(value || '').split('.');
    if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return null;
    return parts.reduce((n, part) => (n * 256) + Number(part), 0) >>> 0;
}

function parseCidr(value) {
    const match = String(value || '').match(/^([^/]+)\/(\d{1,2})$/);
    if (!match) return null;
    const ip = ipv4ToNumber(match[1]);
    const prefix = Number(match[2]);
    if (ip === null || prefix < 8 || prefix > 30) return null;
    const mask = (0xffffffff << (32 - prefix)) >>> 0;
    return { first: (ip & mask) >>> 0, last: ((ip & mask) | (~mask >>> 0)) >>> 0, prefix };
}

function validPublicKey(value) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(value)) return false;
    const bytes = Buffer.from(value, 'base64');
    return bytes.length === 32 && bytes.toString('base64') === value;
}

function isPlaceholder(value) {
    return !value || /CHANGE_ME|PLACEHOLDER|YOUR[_ -]|<[^>]+>|^your[_ -]/i.test(value.trim());
}

function validateConfig(values) {
    const checks = [];
    const check = (name, ok, reason) => checks.push({ name, status: ok ? 'PASS' : 'FAIL', reason: ok ? '' : reason });
    const secret = (name, minimum = 24) => {
        const value = String(values[name] || '');
        check(name, !isPlaceholder(value) && value.length >= minimum, `must be configured, non-placeholder, and at least ${minimum} characters`);
    };

    for (const name of ['DB_PASSWORD', 'DB_ROOT_PASSWORD', 'REDIS_PASSWORD']) secret(name);
    secret('SESSION_SECRET', 32);
    secret('ROUTER_REGISTRATION_SECRET', 32);
    const encryptionKey = String(values.ENCRYPTION_KEY || '');
    check('ENCRYPTION_KEY', !isPlaceholder(encryptionKey) && /^(?:[0-9a-f]{64}|.{32,})$/i.test(encryptionKey), 'must be a stable non-placeholder 64-hex key or at least 32 characters');

    const network = parseCidr(values.WG_NETWORK || '10.60.0.0/24');
    check('WG_NETWORK', !!network, 'must be a valid IPv4 CIDR from /8 through /30');
    const serverIp = ipv4ToNumber(values.WG_SERVER_IP || '10.60.0.1');
    check('WG_SERVER_IP', !!network && serverIp !== null && serverIp > network.first && serverIp < network.last,
        'must be a usable host address inside WG_NETWORK');
    const port = Number(values.WG_PORT || 51820);
    check('WG_PORT', Number.isInteger(port) && port >= 1 && port <= 65535, 'must be an integer from 1 through 65535');
    const publicKey = String(values.WG_SERVER_PUBLIC_KEY || '').trim();
    check('WG_SERVER_PUBLIC_KEY', !isPlaceholder(publicKey) && validPublicKey(publicKey), 'must be the actual host public key in canonical 32-byte base64 form');

    const endpoint = String(values.SERVER_PUBLIC_HOST || values.SERVER_PUBLIC_IP || '').trim();
    check('SERVER_PUBLIC_HOST or SERVER_PUBLIC_IP', !!endpoint && !/[\s/]/.test(endpoint) && !isPlaceholder(endpoint), 'must be a stable router-reachable hostname or IP');

    // FreeRADIUS is part of the production Compose topology and RouterOS
    // generation consumes this shared value even when the optional app module
    // flag is false.
    secret('RADIUS_SECRET', 16);

    if (String(values.CLICKPESA_TEST_MODE).toLowerCase() !== 'true') {
        for (const name of ['CLICKPESA_CLIENT_ID', 'CLICKPESA_API_KEY', 'CLICKPESA_CHECKSUM_KEY']) secret(name, 16);
        const webhookAuth = values.CLICKPESA_WEBHOOK_SECRET || values.CLICKPESA_CHECKSUM_KEY;
        check('CLICKPESA_WEBHOOK_SECRET or CLICKPESA_CHECKSUM_KEY', !isPlaceholder(String(webhookAuth || '')) && String(webhookAuth || '').length >= 16,
            'live callbacks require the provider webhook secret or checksum key');
    } else {
        checks.push({ name: 'CLICKPESA live credentials', status: 'PASS', reason: 'not required while CLICKPESA_TEST_MODE=true' });
    }
    return checks;
}

function runCli(argv = process.argv.slice(2), env = process.env) {
    let envPath = path.resolve(process.cwd(), '.env');
    const option = argv.indexOf('--env-file');
    if (option >= 0) {
        if (!argv[option + 1]) {
            process.stderr.write('Usage: node scripts/validate-production-config.js [--env-file path]\n');
            return 2;
        }
        envPath = path.resolve(argv[option + 1]);
    }
    let fileValues;
    try { fileValues = dotenv.parse(fs.readFileSync(envPath)); }
    catch (_) {
        process.stdout.write(`ENV_FILE=FAIL (${path.basename(envPath)} is missing or unreadable)\n`);
        return 1;
    }
    const values = { ...fileValues, ...env };
    const results = validateConfig(values);
    for (const result of results) {
        process.stdout.write(`${result.name}=${result.status}${result.reason ? ` (${result.reason})` : ''}\n`);
    }
    const failures = results.filter(result => result.status === 'FAIL').length;
    process.stdout.write(`RESULT=${failures ? 'FAIL' : 'PASS'} failures=${failures}\n`);
    return failures ? 1 : 0;
}

if (require.main === module) process.exitCode = runCli();

module.exports = { validateConfig, runCli, parseCidr, validPublicKey };
