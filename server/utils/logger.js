import fs from 'fs';
import path from 'path';
import { env } from '../config/env.js';

const MAX_LOG_BYTES = 5 * 1024 * 1024; // 5 MB active + 1 rotated backup (.1.log)
const SECRET_KEY_RE = /uri|password|passwd|secret|token|cookie|authorization/i;
const MONGO_URI_RE = /mongodb(?:\+srv)?:\/\/[^\s"'`]+/gi;

export function redactString(value) {
  return String(value).replace(MONGO_URI_RE, 'mongodb://<redacted>');
}

function sanitizeMeta(value, seen = new WeakSet()) {
  if (value === null || value === undefined) return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message || ''),
      ...(value.code ? { code: value.code } : {}),
      ...(value.stack ? { stack: redactString(value.stack.split('\n').slice(0, 6).join(' | ')) } : {}),
    };
  }
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value !== 'object') return redactString(value);
  if (seen.has(value)) return '[Circular]';
  seen.add(value);

  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => sanitizeMeta(item, seen));
  }

  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SECRET_KEY_RE.test(k)) {
      out[k] = '<redacted>';
    } else {
      out[k] = sanitizeMeta(v, seen);
    }
  }
  return out;
}

function rotateIfNeeded(filePath, maxBytes) {
  try {
    if (!fs.existsSync(filePath)) return;
    const stat = fs.statSync(filePath);
    if (stat.size < maxBytes) return;
    const backupPath = filePath.replace(/\.log$/i, '') + '.1.log';
    fs.renameSync(filePath, backupPath);
  } catch {
    // Never let rotation issues interrupt automation.
  }
}

export function formatLogLine(level, scope, message, meta) {
  const ts = new Date().toISOString();
  const safeMsg = redactString(message);
  let line = `${ts} [${level.toUpperCase()}] [${scope}] ${safeMsg}`;
  if (meta !== undefined) {
    try {
      line += ` | ${JSON.stringify(sanitizeMeta(meta))}`;
    } catch {
      line += ' | [Unserializable meta]';
    }
  }
  return `${line}\n`;
}

export function appendLogLine(line, { filePath = env.logFile, maxBytes = MAX_LOG_BYTES } = {}) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    rotateIfNeeded(filePath, maxBytes);
    fs.appendFileSync(filePath, line, 'utf8');
  } catch {
    // Swallow filesystem failures so logging cannot crash the app.
  }
}

export function createLogger(scope, options = {}) {
  const write = (level, message, meta) => {
    const line = formatLogLine(level, scope, message, meta);
    appendLogLine(line, options);
  };

  return {
    debug: (message, meta) => write('debug', message, meta),
    info: (message, meta) => write('info', message, meta),
    warn: (message, meta) => write('warn', message, meta),
    error: (message, meta) => write('error', message, meta),
  };
}
