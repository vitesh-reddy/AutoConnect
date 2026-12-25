const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildKeywordQuery,
  buildSearchUrl,
  resolveKeywords,
  resolveCompanyIds,
  parseCompanyIdsFromUrl,
  resolveGeoUrns,
  resolveLocationTerms,
  getPageUrl,
  cleanProfileUrl,
  sanitizeMarkdownCell,
  sanitizeMarkdownUrl,
  formatMarkdownRow,
  parseLogEntries,
  countRecentLiveSends,
  matchesAnyKeyword,
  matchesCurrentCompany,
  matchesLocation,
  parseNonNegativeInt,
  hasUsableCredentials,
  isFeedUrl,
  isAuthGateUrl,
  DAY_MS,
} = require('../script');

test('parseNonNegativeInt preserves 0 and rejects invalid values', () => {
  assert.equal(parseNonNegativeInt('0', 20), 0);
  assert.equal(parseNonNegativeInt('15', 20), 15);
  assert.equal(parseNonNegativeInt('', 20), 20);
  assert.equal(parseNonNegativeInt(undefined, 20), 20);
  assert.equal(parseNonNegativeInt('-5', 20), 20);
  assert.equal(parseNonNegativeInt('10abc', 20), 20);
});

test('hasUsableCredentials rejects missing and placeholder values', () => {
  assert.equal(hasUsableCredentials('your_email@example.com', 'secret'), false);
  assert.equal(hasUsableCredentials('me@example.com', 'your_password'), false);
  assert.equal(hasUsableCredentials('', 'secret'), false);
  assert.equal(hasUsableCredentials('me@example.com', 'secret'), true);
});

test('resolveGeoUrns and resolveLocationTerms handle aliases and overrides', () => {
  assert.deepEqual(resolveGeoUrns('', 'Bangalore'), ['100811329', '105214831']);
  assert.deepEqual(resolveLocationTerms('Bangalore'), ['bengaluru', 'bangalore']);
  assert.deepEqual(resolveGeoUrns('123, 456', 'Hyderabad'), ['123', '456']);
  assert.deepEqual(resolveGeoUrns('', 'UnknownCity'), []);
  assert.deepEqual(resolveLocationTerms('UnknownCity'), ['unknowncity']);
  assert.deepEqual(resolveLocationTerms(''), []);
});

test('buildKeywordQuery, buildSearchUrl, and getPageUrl format URLs properly', () => {
  assert.equal(buildKeywordQuery(['Android']), 'Android');
  assert.equal(buildKeywordQuery(['Android', 'Kotlin']), '("Android" OR "Kotlin")');

  const url = buildSearchUrl('Android', ['100', '200']);
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get('keywords'), 'Android');
  assert.equal(parsed.searchParams.get('origin'), 'FACETED_SEARCH');
  assert.equal(parsed.searchParams.get('geoUrn'), '["100","200"]');

  assert.equal(new URL(getPageUrl(url, 3)).searchParams.get('page'), '3');
});

test('cleanProfileUrl normalizes query, hash, and trailing slashes', () => {
  assert.equal(
    cleanProfileUrl('https://www.linkedin.com/in/jane-doe/?trk=abc#top'),
    'https://www.linkedin.com/in/jane-doe'
  );
  assert.equal(cleanProfileUrl('N/A'), 'N/A');
});

test('matchesAnyKeyword respects word boundaries and symbols', () => {
  assert.equal(matchesAnyKeyword('Senior Android Developer', ['Android']), 'Android');
  assert.equal(matchesAnyKeyword('Androids Engineer', ['Android']), undefined);
  assert.equal(matchesAnyKeyword('Systems Engineer (C++ / Rust)', ['C++']), 'C++');
  assert.equal(matchesAnyKeyword('Backend .NET Developer', ['.NET']), '.NET');
});

test('matchesLocation checks configured terms', () => {
  assert.equal(matchesLocation('Greater Hyderabad Area', ['hyderabad']), true);
  assert.equal(matchesLocation('Mumbai, India', ['hyderabad']), false);
  assert.equal(matchesLocation('Anywhere', []), true);
});

test('isFeedUrl and isAuthGateUrl handle trailing slash variations', () => {
  assert.equal(isFeedUrl('https://www.linkedin.com/feed'), true);
  assert.equal(isFeedUrl('https://www.linkedin.com/feed/'), true);
  assert.equal(isFeedUrl('https://www.linkedin.com/login'), false);

  assert.equal(isAuthGateUrl('https://www.linkedin.com/login'), true);
  assert.equal(isAuthGateUrl('https://www.linkedin.com/checkpoint/challenge/123'), true);
  assert.equal(isAuthGateUrl('https://www.linkedin.com/search/results/people/'), false);
});

test('markdown sanitizers prevent broken table rows and links', () => {
  assert.equal(sanitizeMarkdownCell('Lead\nDev | Mobile\tEng'), 'Lead Dev \\| Mobile Eng');
  assert.equal(sanitizeMarkdownUrl('https://example.com/a (b)'), 'https://example.com/a%28b%29');

  const row = formatMarkdownRow({
    name: 'Alice | B',
    headline: 'Senior\nAndroid Dev',
    location: 'Bengaluru',
    profileUrl: 'https://www.linkedin.com/in/alice-b/',
    status: 'Live Request Sent',
    timestamp: '2026-12-24T00:00:00.000Z',
  });
  assert.equal(
    row,
    '| Alice \\| B | Senior Android Dev | Bengaluru | [Profile](https://www.linkedin.com/in/alice-b) | Live Request Sent | 2026-12-24T00:00:00.000Z |'
  );
});

test('parseLogEntries handles merged/split rows, retryable statuses, and headline text', () => {
  const md = [
    '# LinkedIn Automation Log',
    '',
    '| Name | Headline | Location | Profile Link | Action Status | Timestamp |',
    '| --- | --- | --- | --- | --- | --- |',
    '| One | TEST_MATCH enthusiast | Bengaluru | [Profile](https://www.linkedin.com/in/one/) | Live Request Sent | 2026-12-24T01:00:00.000Z || Two | Dev | Bengaluru | [Profile](https://www.linkedin.com/in/two) | Live Request Sent | 2026-12-24T02:00:00.000Z |',
    '| Three | Android\n(6 yrs) | Bengaluru | [Profile](https://www.linkedin.com/in/three/) | Connect Button Not Accessible | 2026-12-24T03:00:00.000Z |',
    '| Four | Android | Bengaluru | [Profile](https://www.linkedin.com/in/four) | TEST_MATCH (Dry Run) | 2026-12-24T04:00:00.000Z |',
    '| Five | Android | Bengaluru | [Profile](https://www.linkedin.com/in/five) | Limit Reached | 2026-12-24T05:00:00.000Z |',
    '| Six | Android | Bengaluru | [Profile](https://www.linkedin.com/in/six) | Session Expired | 2026-12-24T06:00:00.000Z |',
  ].join('\n');

  const { sentUrls, liveTimestamps } = parseLogEntries(md);
  assert.deepEqual([...sentUrls].sort(), [
    'https://www.linkedin.com/in/one',
    'https://www.linkedin.com/in/three',
    'https://www.linkedin.com/in/two',
  ]);
  assert.equal(liveTimestamps.length, 2);
});

test('countRecentLiveSends calculates rolling 24h and 7d counts', () => {
  const now = Date.parse('2026-12-24T12:00:00.000Z');
  const timestamps = [
    now - 1000,               // last 24h & 7d
    now - 23 * 3600 * 1000,   // last 24h & 7d
    now - 3 * DAY_MS,         // last 7d only
    now - 8 * DAY_MS,         // older than 7d
    now + 60 * 1000,          // future clock skew ignored
  ];
  assert.deepEqual(countRecentLiveSends(timestamps, now), { last24h: 2, last7d: 3 });
});

test('resolveKeywords defaults to [] when filtering by company with blank keywords', () => {
  assert.deepEqual(resolveKeywords('', true), []);
  assert.deepEqual(resolveKeywords(undefined, true), []);
  assert.deepEqual(resolveKeywords('Android, Kotlin', true), ['Android', 'Kotlin']);
  assert.deepEqual(resolveKeywords('', false), ['Senior Android Developer']);
});

test('resolveCompanyIds and parseCompanyIdsFromUrl handle map, overrides, and unresolved names', () => {
  assert.deepEqual(resolveCompanyIds('', ['Google']), { resolvedIds: ['1441'], unresolvedNames: [] });
  assert.deepEqual(resolveCompanyIds('', ['Google', 'Acme Corp']), { resolvedIds: ['1441'], unresolvedNames: ['Acme Corp'] });
  assert.deepEqual(resolveCompanyIds('999, 888', ['Google']), { resolvedIds: ['999', '888'], unresolvedNames: [] });

  const url = buildSearchUrl('', ['102767464'], ['1441']);
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get('keywords'), null);
  assert.equal(parsed.searchParams.get('currentCompany'), '["1441"]');
  assert.deepEqual(parseCompanyIdsFromUrl(url), ['1441']);
  assert.deepEqual(parseCompanyIdsFromUrl('not-a-url'), []);
});

test('matchesCurrentCompany accepts current employees and rejects former/certified mentions', () => {
  assert.equal(matchesCurrentCompany({ headline: 'Senior Software Engineer at Google' }, ['Google']), 'Google');
  assert.equal(matchesCurrentCompany({ headline: 'SDE-2 @Google | Kotlin' }, ['Google']), 'Google');
  assert.equal(matchesCurrentCompany({ headline: 'Staff Engineer', snippet: 'Current: Staff Engineer at Google' }, ['Google']), 'Google');
  assert.equal(matchesCurrentCompany({ headline: 'SWE at Microsoft | Ex-Google' }, ['Google']), undefined);
  assert.equal(matchesCurrentCompany({ headline: 'Former Google Engineer' }, ['Google']), undefined);
  assert.equal(matchesCurrentCompany({ headline: 'Staff Engineer', snippet: 'Past: Software Engineer at Google' }, ['Google']), undefined);
  assert.equal(matchesCurrentCompany({ headline: 'Google Cloud Certified Architect at TCS' }, ['Google']), undefined);
  assert.equal(matchesCurrentCompany({ headline: 'Senior Engineer at Meta', snippet: 'Summary: Loves Google tech' }, ['Google']), undefined);
});
