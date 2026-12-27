import { createLogger } from '../utils/logger.js';

const log = createLogger('server');

/** Answers every error as `{ error, code }`. Express recognises an error handler by its four parameters. */
export function errorHandler(err, req, res, _next) {
  const status = err.status || (err.name === 'ValidationError' ? 400 : 500);
  const code = err.code || (err.type === 'entity.parse.failed' ? 'INVALID_JSON' : 'INTERNAL_ERROR');
  const isUnexpected = !err.status && status >= 500;
  const meta = { method: req.method, url: req.originalUrl, status, code, error: isUnexpected ? err : err.message };
  if (isUnexpected) log.error('Unhandled request error', meta);
  else log.warn('Request rejected', meta);
  res.status(status).json({ error: err.message || 'Internal server error.', code });
}
