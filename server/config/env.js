import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// Tests must never read the real .env, which points at the user's data. Node's test runner sets NODE_TEST_CONTEXT.
if (!process.env.NODE_TEST_CONTEXT) {
  dotenv.config({ path: path.join(REPO_ROOT, '.env'), quiet: true });
}

const rawUserDataDir = process.env.PLAYWRIGHT_USER_DATA_DIR || './playwright-profile';
const rawLogFile = process.env.LOG_FILE || './logs/app.log';

export const env = {
  host: (process.env.HOST || '127.0.0.1').trim(),
  port: Number.parseInt(process.env.PORT || '4000', 10) || 4000,
  mongoUri: (process.env.MONGODB_URI || '').trim(),
  userDataDir: path.resolve(REPO_ROOT, rawUserDataDir),
  logFile: path.resolve(REPO_ROOT, rawLogFile),
  legacyLogPath: path.join(REPO_ROOT, 'data', 'profiles_log.md'),
};

export function assertMongoUriConfigured() {
  if (!env.mongoUri) {
    console.warn('⚠️ MONGODB_URI is not set in .env. Database endpoints will remain disconnected until configured.');
    return false;
  }
  return true;
}
