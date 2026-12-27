import '../../test-helpers/testEnv.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLegacySentProfiles } from '../../scripts/importLegacyLog.js';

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
