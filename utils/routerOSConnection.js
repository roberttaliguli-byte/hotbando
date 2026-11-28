'use strict';

const { RouterOSAPI } = require('node-routeros');

function validateRouterConnectionOptions({ host, user, password, port }) {
  if (typeof host !== 'string' || !host.trim()) throw new Error('Router host is required');
  if (typeof user !== 'string' || !user.trim()) throw new Error('Router username is required');
  if (typeof password !== 'string' || !password.trim()) throw new Error('Router password is required');
  const parsedPort = Number(port);
  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    throw new Error('Router API port is invalid');
  }
  return parsedPort;
}

function buildRouterOSOptions(options) {
  const port = validateRouterConnectionOptions(options);
  return {
    host: options.host.trim(),
    user: options.user.trim(),
    password: options.password,
    port,
    timeout: options.timeout || 10,
    ...(port === 8729 ? { tls: { rejectUnauthorized: true } } : {})
  };
}

async function connectRouterOS(options, Api = RouterOSAPI) {
  const connection = new Api(buildRouterOSOptions(options));
  let timeout;
  try {
    await Promise.race([
      connection.connect(),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Router API connection timed out')), options.connectTimeoutMs || 8000);
      })
    ]);
    return connection;
  } catch (error) {
    try { connection.close(); } catch (_) {}
    throw error;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

module.exports = { buildRouterOSOptions, validateRouterConnectionOptions, connectRouterOS };
