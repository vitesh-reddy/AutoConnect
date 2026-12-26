/**
 * Isolates a test process from the developer's real AutoConnect setup.
 *
 * Import this FIRST in every test file (ES modules evaluate imports in order, so it runs
 * before config/env.js reads process.env). `npm test` also preloads it with `--import`.
 * Values set here win because dotenv never overrides variables that already exist.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

export const TEST_TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'autoconnect-test-'));

process.env.MONGODB_URI = '';
process.env.HOST = '127.0.0.1';
process.env.PORT = '4000';
process.env.PLAYWRIGHT_USER_DATA_DIR = path.join(TEST_TMP_DIR, 'playwright-profile');
process.env.LOG_FILE = path.join(TEST_TMP_DIR, 'app.log');

process.on('exit', () => {
  fs.rmSync(TEST_TMP_DIR, { recursive: true, force: true });
});
