'use strict';

const fs = require('fs');
const path = require('path');

class WireGuardHostStatusError extends Error {
    constructor(code, message) {
        super(message);
        this.name = 'WireGuardHostStatusError';
        this.code = code;
    }
}

function statusFilePath(statusPath, fsImpl = fs) {
    try {
        if (fsImpl.statSync(statusPath).isDirectory()) return path.join(statusPath, 'status.json');
    } catch (_) {
        // A missing file is reported by readStatusFile with a stable error code.
    }
    return statusPath;
}

function readStatusFile(statusPath, fsImpl = fs) {
    const resolvedPath = statusFilePath(statusPath, fsImpl);
    let text;
    try {
        text = fsImpl.readFileSync(resolvedPath, 'utf8');
    } catch (error) {
        const code = error && error.code === 'EISDIR' ? 'WG_HOST_STATUS_IS_DIRECTORY' : 'WG_HOST_STATUS_UNAVAILABLE';
        throw new WireGuardHostStatusError(code, 'WireGuard host status is unavailable as a readable JSON file');
    }
    try {
        const value = JSON.parse(text);
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid status shape');
        return value;
    } catch (_) {
        throw new WireGuardHostStatusError('WG_HOST_STATUS_INVALID', 'WireGuard host status JSON is invalid');
    }
}

function ipv4ToNumber(value) {
    const parts = String(value).split('.');
    if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return null;
    return parts.reduce((n, part) => (n * 256) + Number(part), 0) >>> 0;
}

function parseInterfaceCidr(value) {
    const match = String(value || '').match(/^([^/]+)\/(\d{1,2})$/);
    if (!match) return null;
    const address = ipv4ToNumber(match[1]);
    const prefix = Number(match[2]);
    if (address === null || prefix < 1 || prefix > 30) return null;
    const mask = (0xffffffff << (32 - prefix)) >>> 0;
    const network = (address & mask) >>> 0;
    return { address: match[1], prefix, network, cidr: `${numberToIpv4(network)}/${prefix}` };
}

function numberToIpv4(value) {
    return [24, 16, 8, 0].map(shift => (value >>> shift) & 255).join('.');
}

function isWireGuardPublicKey(value) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(value)) return false;
    try {
        const bytes = Buffer.from(value, 'base64');
        return bytes.length === 32 && bytes.some(byte => byte !== 0) && bytes.toString('base64') === value;
    } catch (_) {
        return false;
    }
}

function validateHostIdentity(status, expected, { nowMs = Date.now(), maxAgeSeconds = 180 } = {}) {
    const fail = (code, message) => { throw new WireGuardHostStatusError(code, message); };
    if (status.running !== true) fail('WG_HOST_INTERFACE_DOWN', 'WireGuard host interface is not reported running');
    if (status.interface !== expected.interfaceName) fail('WG_HOST_INTERFACE_MISMATCH', 'WireGuard host interface name does not match application configuration');
    if (Number(status.listenPort) !== Number(expected.listenPort)) fail('WG_HOST_PORT_MISMATCH', 'WireGuard host listen port does not match application configuration');

    const interfaceCidr = parseInterfaceCidr(status.interfaceAddress);
    if (!interfaceCidr) fail('WG_HOST_ADDRESS_INVALID', 'WireGuard host interface address is missing or invalid');
    const expectedServer = ipv4ToNumber(expected.serverIp);
    const networkMatch = String(expected.network || '').match(/^([^/]+)\/(\d{1,2})$/);
    if (!networkMatch) fail('WG_APP_NETWORK_INVALID', 'Application WireGuard network configuration is invalid');
    const networkAddress = ipv4ToNumber(networkMatch[1]);
    const prefix = Number(networkMatch[2]);
    if (networkAddress === null || prefix < 1 || prefix > 30 || expectedServer === null) {
        fail('WG_APP_NETWORK_INVALID', 'Application WireGuard address configuration is invalid');
    }
    const mask = (0xffffffff << (32 - prefix)) >>> 0;
    const normalizedExpectedNetwork = `${numberToIpv4((networkAddress & mask) >>> 0)}/${prefix}`;
    if (interfaceCidr.address !== expected.serverIp || interfaceCidr.cidr !== normalizedExpectedNetwork) {
        fail('WG_HOST_NETWORK_MISMATCH', 'Live WireGuard interface address or subnet differs from application configuration');
    }
    if (!isWireGuardPublicKey(status.serverPublicKey)) fail('WG_HOST_PUBLIC_KEY_MISSING', 'Live WireGuard server public key is missing or invalid');
    if (expected.serverPublicKey && status.serverPublicKey !== expected.serverPublicKey) {
        fail('WG_SERVER_PUBLIC_KEY_MISMATCH', 'Configured WireGuard server public key does not match the live host identity');
    }
    const updatedAt = Number(status.updatedAt);
    const ageSeconds = (nowMs / 1000) - updatedAt;
    if (!Number.isFinite(updatedAt) || ageSeconds < -30 || ageSeconds > maxAgeSeconds) {
        fail('WG_HOST_STATUS_STALE', 'WireGuard host identity status is stale');
    }
    if (status.applyBlocked === true) fail('WG_HOST_APPLY_BLOCKED', 'WireGuard host watcher is blocking peer changes');
    if (status.applyError) fail('WG_HOST_APPLY_FAILED', 'WireGuard host watcher reported an unsuccessful apply');
    return {
        interface: status.interface,
        interfaceAddress: status.interfaceAddress,
        listenPort: Number(status.listenPort),
        serverPublicKey: status.serverPublicKey,
        updatedAt
    };
}

module.exports = {
    WireGuardHostStatusError,
    statusFilePath,
    readStatusFile,
    validateHostIdentity,
    isWireGuardPublicKey
};
