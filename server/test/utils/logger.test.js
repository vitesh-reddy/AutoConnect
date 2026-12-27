import '../../test-helpers/testEnv.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLogger, formatLogLine } from '../../utils/logger.js';

test('createLogger writes formatted lines, redacts secrets, and rotates oversized files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'autoconnect-log-'));
  const filePath = path.join(tmpDir, 'app.log');
  try {
    const formatted = formatLogLine('warn', 'test', 'Bad uri mongodb+srv://alice:s3cr3t@cluster.mongodb.net/db', {
      password: 'hidden',
      token: 'abc',
      ok: true,
      err: new Error('Failed mongodb://bob:pw@host/db'),
    });
    assert.match(formatted, /\[WARN\] \[test\]/);
    assert.ok(!formatted.includes('s3cr3t'));
    assert.ok(!formatted.includes('hidden'));
    assert.ok(!formatted.includes('bob:pw'));
    assert.ok(formatted.includes('"<redacted>"'));
    assert.ok(formatted.includes('mongodb://<redacted>'));

    const logger = createLogger('rotate-test', { filePath, maxBytes: 60 });
    logger.info('First entry padding to exceed maxBytes threshold cleanly', { idx: 1 });
    logger.debug('Second entry triggers rotation', { idx: 2 });

    const backupPath = path.join(tmpDir, 'app.1.log');
    assert.equal(fs.existsSync(filePath), true);
    assert.equal(fs.existsSync(backupPath), true);
    assert.match(fs.readFileSync(backupPath, 'utf8'), /First entry/);
    assert.match(fs.readFileSync(filePath, 'utf8'), /Second entry/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
