import net from 'net';
import os from 'os';
import cors from 'cors';
import { env } from '../config/env.js';

const DEV_CLIENT_ORIGINS = ['http://127.0.0.1:5173', 'http://localhost:5173'];
const ALLOWED_ORIGINS = new Set([
  ...DEV_CLIENT_ORIGINS,
  `http://${env.host}:${env.port}`,
  `http://localhost:${env.port}`,
]);
const LOCAL_NAMES = new Set(['localhost', env.host.toLowerCase(), os.hostname().toLowerCase()]);

function forbidden(message, code) {
  return Object.assign(new Error(message), { status: 403, code });
}

/**
 * A website can point its own name at 127.0.0.1 (DNS rebinding) and then read this API as "same origin".
 * That needs a DNS name, so IP addresses and this computer's own names are safe to accept.
 */
function isLocalHost(host) {
  try {
    const { hostname } = new URL(`http://${host}`);
    return LOCAL_NAMES.has(hostname) || net.isIP(hostname.replace(/^\[|\]$/g, '')) !== 0;
  } catch {
    return false;
  }
}

function requireLocalHost(req, _res, next) {
  if (isLocalHost(req.headers.host)) return next();
  next(forbidden(`Open AutoConnect at http://localhost:${env.port} instead of this address.`, 'HOST_NOT_ALLOWED'));
}

const requireKnownOrigin = cors((req, callback) => {
  const { origin, host } = req.headers;
  if (!origin || ALLOWED_ORIGINS.has(origin) || origin === `http://${host}`) {
    return callback(null, { origin: true });
  }
  callback(forbidden(`Origin not allowed by CORS: ${origin}`, 'CORS_ORIGIN_DENIED'));
});

/** There is no login, so these two checks are what keeps other websites out. */
export const requestGuard = [requireLocalHost, requireKnownOrigin];
