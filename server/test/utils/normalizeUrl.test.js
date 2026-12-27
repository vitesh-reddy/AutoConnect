import '../../test-helpers/testEnv.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLinkedInUrl } from '../../utils/normalizeUrl.js';

const IN = 'https://www.linkedin.com/in/';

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

test('saved keys keep their form: decoded, lowercase, no trailing slash, query or fragment', () => {
  for (const [input, key] of [
    [`${IN}Asha-Verma-1a2b3c/`, 'asha-verma-1a2b3c'],
    ['https://in.linkedin.com/in/asha%2Dverma?trk=x#about', 'asha-verma'],
    [`${IN}jos%C3%A9-garc%C3%ADa/`, 'josé-garcía'],
    [`${IN}JOSÉ-garcía`, 'josé-garcía'],
    [`${IN}%E0%A4%86%E0%A4%B6%E0%A4%BE-verma`, 'आशा-verma'],
    [`${IN}asha%2F`, 'asha'],
    [`${IN}100%25-asha`, '100%-asha'],
    [`${IN}bad%E0%A4%A`, 'bad%e0%a4%a'],
    ['/in/asha-verma/overlay/contact-info/', 'asha-verma'],
  ]) {
    assert.equal(normalizeLinkedInUrl(input), `${IN}${key}`, input);
  }
});

test('an encoded separator in a slug cannot turn the key into a link to someone else', () => {
  for (const [input, key] of [
    [`${IN}asha%2Fverma`, 'asha%2fverma'],
    [`${IN}asha%3Fverma`, 'asha%3fverma'],
    [`${IN}asha%23verma`, 'asha%23verma'],
    [`${IN}asha%5Cverma`, 'asha%5cverma'],
  ]) {
    const url = normalizeLinkedInUrl(input);
    assert.equal(url, `${IN}${key}`, input);
    assert.equal(new URL(url).pathname, `/in/${key}`, 'the browser opens the same slug');
    assert.equal(normalizeLinkedInUrl(url), url, 'normalising twice changes nothing');
  }
});
