import '../test-helpers/testEnv.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { normalizeLinkedInUrl } from '../utils/normalizeUrl.js';
import { DEFAULT_SETTINGS, validateSettingsUpdate } from '../models/Settings.js';
import { parseLegacySentProfiles } from '../scripts/importLegacyLog.js';
import { createLogger, formatLogLine } from '../utils/logger.js';

test('normalizeLinkedInUrl canonicalizes valid profiles and rejects non-profiles', () => {
  assert.equal(
    normalizeLinkedInUrl('https://in.linkedin.com/in/Jane-Doe-123/?miniProfileUrn=urn%3Ali'),
    'https://www.linkedin.com/in/jane-doe-123'
  );
  assert.equal(normalizeLinkedInUrl('/in/john-smith/overlay/contact-info/'), 'https://www.linkedin.com/in/john-smith');
  assert.equal(
    normalizeLinkedInUrl('https://www.linkedin.com/in/alice%2Dbob/#section'),
    'https://www.linkedin.com/in/alice-bob'
  );
  assert.equal(normalizeLinkedInUrl('https://www.linkedin.com/search/results/people/'), null);
  assert.equal(normalizeLinkedInUrl('https://www.linkedin.com/company/google/'), null);
  assert.equal(normalizeLinkedInUrl('https://example.com/in/someone'), null);
  assert.equal(normalizeLinkedInUrl('ftp://www.linkedin.com/in/someone'), null);
  assert.equal(
    normalizeLinkedInUrl('https://www.linkedin.com/in/bad%E0%A4%A'),
    'https://www.linkedin.com/in/bad%e0%a4%a'
  );
  assert.equal(normalizeLinkedInUrl(''), null);
  assert.equal(normalizeLinkedInUrl(null), null);
});

test('validateSettingsUpdate enforces bounds and minDelaySec <= maxDelaySec', () => {
  assert.deepEqual(validateSettingsUpdate({ defaultMaxFetch: 80 }, DEFAULT_SETTINGS), {
    valid: true,
    value: { defaultMaxFetch: 80, minDelaySec: 15, maxDelaySec: 45, dailySoftLimit: 60 },
  });

  assert.equal(validateSettingsUpdate({ minDelaySec: 50, maxDelaySec: 30 }, DEFAULT_SETTINGS).valid, false);
  assert.equal(validateSettingsUpdate({ defaultMaxFetch: 0 }, DEFAULT_SETTINGS).valid, false);
  assert.equal(validateSettingsUpdate({ defaultMaxFetch: 151 }, DEFAULT_SETTINGS).valid, false);
  assert.equal(validateSettingsUpdate({ minDelaySec: 4 }, DEFAULT_SETTINGS).valid, false);
  assert.equal(validateSettingsUpdate({ maxDelaySec: 301 }, DEFAULT_SETTINGS).valid, false);
  assert.equal(validateSettingsUpdate({ dailySoftLimit: 201 }, DEFAULT_SETTINGS).valid, false);
  assert.equal(validateSettingsUpdate({ defaultMaxFetch: 12.5 }, DEFAULT_SETTINGS).valid, false);
});

test('parseLegacySentProfiles imports only Live Request Sent rows and handles edge formatting', () => {
  const md = [
    '# LinkedIn Automation Log',
    '',
    '| Name | Headline | Location | Profile Link | Action Status | Timestamp |',
    '| --- | --- | --- | --- | --- | --- |',
    '| Jane Doe | SWE \\| Mobile | Hyderabad | [Profile](https://in.linkedin.com/in/Jane-Doe/?trk=1) | Live Request Sent | 2026-12-01T10:00:00.000Z || John | Dev | N/A | [Profile](https://www.linkedin.com/in/john/) | Live Request Sent | 2026-12-02T10:00:00.000Z |',
    '| Skip Me | Android | Bengaluru | [Profile](https://www.linkedin.com/in/skip-me) | Connect Button Not Accessible | 2026-12-03T10:00:00.000Z |',
    '| Dry Run | Android | Bengaluru | [Profile](https://www.linkedin.com/in/dry-run) | TEST_MATCH (Dry Run) | 2026-12-04T10:00:00.000Z |',
    '| Dup Jane | SWE | Hyderabad | [Profile](https://www.linkedin.com/in/jane-doe) | Live Request Sent | 2026-12-05T10:00:00.000Z |',
    '| Split User | Android\nDeveloper | Chennai | [Profile](https://www.linkedin.com/in/split-user) | Live Request Sent | 2026-12-06T10:00:00.000Z |',
  ].join('\n');

  const records = parseLegacySentProfiles(md);
  assert.equal(records.length, 3);
  assert.equal(records[0].profileUrl, 'https://www.linkedin.com/in/jane-doe');
  assert.equal(records[0].headline, 'SWE | Mobile');
  assert.equal(records[0].status, 'sent');
  assert.equal(records[1].profileUrl, 'https://www.linkedin.com/in/john');
  assert.equal(records[1].location, '');
  assert.equal(records[2].profileUrl, 'https://www.linkedin.com/in/split-user');
  assert.equal(records[2].headline, 'Android Developer');
  assert.deepEqual(parseLegacySentProfiles(''), []);
});

test('a legacy row with no readable date is imported without one, so it does not count as sent today', () => {
  const row = (slug, date) =>
    `| ${slug} | Dev | N/A | [Profile](https://www.linkedin.com/in/${slug}) | Live Request Sent | ${date} |`;
  const records = parseLegacySentProfiles(
    [row('dated', '2026-12-01T10:00:00.000Z'), row('undated', 'yesterday-ish'), row('blank', '')].join('\n')
  );
  assert.deepEqual(
    records.map((r) => [r.name, r.status, r.sentAt]),
    [
      ['dated', 'sent', new Date('2026-12-01T10:00:00.000Z')],
      ['undated', 'sent', null],
      ['blank', 'sent', null],
    ]
  );
});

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
