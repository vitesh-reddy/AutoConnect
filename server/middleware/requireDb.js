import { getDbState } from '../config/db.js';
import { httpError } from '../utils/httpError.js';

/** Answers 503 while the database is not connected, so no route has to check for itself. */
export function requireDb(_req, _res, next) {
  if (getDbState() !== 'connected') {
    throw httpError(
      503,
      'DB_DISCONNECTED',
      'The database is not connected. Check your internet connection, then try again.'
    );
  }
  next();
}
