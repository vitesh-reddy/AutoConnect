import { getDbState } from '../config/db.js';

/** Answers 503 while the database is not connected, so no route has to check for itself. */
export function requireDb(_req, res, next) {
  if (getDbState() !== 'connected') {
    return res.status(503).json({
      error: 'The database is not connected. The Guide says how to fix it.',
      code: 'DB_DISCONNECTED',
    });
  }
  next();
}
