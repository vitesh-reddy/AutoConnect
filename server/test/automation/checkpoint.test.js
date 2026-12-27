import '../../test-helpers/testEnv.js';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { detectCheckpoint, ensureAuthenticated, isAuthGateUrl } from '../../automation/checkpoint.js';
import { findFirstVisible } from '../../automation/page.js';
import { launchFixtureBrowser } from '../../test-helpers/browser.js';

describe('page checks', () => {
  let fx;
  before(async () => {
    fx = await launchFixtureBrowser({
      '/login': '<main>Sign in</main>',
      '/checkpoint/challenge/9': '<main>Verify it is you</main>',
      '/feed/': '<main>Feed</main>',
      '/hidden-captcha': '<iframe src="/captcha/frame" hidden></iframe>',
      '/captcha-page': '<iframe src="/captcha/frame"></iframe>',
      '/captcha/frame': '<p>Pick the traffic lights</p>',
      '/buttons': '<button class="hidden" hidden>no</button><button class="match">found</button>',
    });
  });
  after(() => fx.close());
  const open = (path) => fx.page.goto(`https://www.linkedin.com${path}`);

  test('selectors.findFirstVisible handles fallback order, broken selectors, and miss timeout', async () => {
    await open('/buttons');
    const found = await findFirstVisible(fx.page, ['button:nope(', '.missing', '.hidden', '.match'], 100);
    assert.equal(await found?.innerText(), 'found');
    assert.equal(await findFirstVisible(fx.page, ['button:nope(', '.hidden'], 50), null);
  });

  test('isAuthGateUrl recognises every login and checkpoint address', () => {
    for (const path of ['/login', '/uas/login?foo=1', '/checkpoint/challenge/1', '/authwall', '/challenge/x']) {
      assert.equal(isAuthGateUrl(`https://www.linkedin.com${path}`), true, path);
    }
    assert.equal(isAuthGateUrl('https://www.linkedin.com/feed/'), false);
    assert.equal(isAuthGateUrl('not-a-url'), false);
  });

  test('login walls, checkpoints and visible captchas are detected, hidden captchas are not', async () => {
    for (const [path, reason] of [
      ['/login', 'login_required'],
      ['/checkpoint/challenge/9', 'checkpoint_or_captcha'],
      ['/captcha-page', 'captcha_frame'],
      ['/hidden-captcha', undefined],
      ['/feed/', undefined],
    ]) {
      await open(path);
      assert.equal((await detectCheckpoint(fx.page))?.reason, reason, path);
    }
  });

  test('ensureAuthenticated keeps asking until the checkpoint is really gone', async () => {
    await open('/checkpoint/challenge/9');
    let attempts = 0;
    const paused = await ensureAuthenticated(fx.page, {
      signal: new AbortController().signal,
      requestManualAttention: async () => {
        attempts++;
        if (attempts === 2) await open('/feed/');
      },
      waitScale: 0.05,
    });
    assert.equal(attempts, 2);
    assert.equal(paused, true);
  });

  test('ensureAuthenticated stops at once when the run was already stopped', async () => {
    await open('/login');
    await assert.rejects(
      () => ensureAuthenticated(fx.page, { signal: AbortSignal.abort(), requestManualAttention: async () => {} }),
      { name: 'AbortError' }
    );
  });
});
