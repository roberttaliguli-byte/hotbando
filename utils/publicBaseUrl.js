const DEFAULT_PUBLIC_BASE_URL = 'https://hotbandowifi.online';

function getPublicBaseUrl(env = process.env) {
    const fallback = env.SERVER_PUBLIC_HOST
        ? `https://${String(env.SERVER_PUBLIC_HOST).trim()}`
        : DEFAULT_PUBLIC_BASE_URL;
    const configured = String(env.PUBLIC_BASE_URL || env.APP_URL || fallback).trim();
    return configured.replace(/\/+$/, '');
}

module.exports = { DEFAULT_PUBLIC_BASE_URL, getPublicBaseUrl };
