import test from 'node:test';
import assert from 'node:assert/strict';
import { findFirstVisible } from '../automation/selectors.js';
import { isAuthGateUrl, detectCheckpoint, ensureAuthenticated } from '../automation/checkpoint.js';
import { interruptibleDelay, randomIntInclusive } from '../automation/delay.js';
import { buildSearchQuery, extractCompanyFromCard, runSearchFetch } from '../automation/search.js';
import { classifyInviteModal, runConnectBatch } from '../automation/connect.js';
import { JobManager } from '../services/jobManager.js';
import { deduplicateProfiles } from '../services/deduplicate.js';
import { Profile } from '../models/Profile.js';

/**
 * Minimal mock Playwright locator helper supporting count/isVisible/isEnabled/
 * isDisabled/getAttribute/click/innerText/waitFor/locator/nth/first/evaluate.
 */
function makeLocator(spec = {}) {
  const loc = {
    first() {
      return loc;
    },
    nth(i) {
      return spec.nth ? spec.nth(i) : loc;
    },
    locator(selector) {
      return spec.locator ? spec.locator(selector) : makeLocator();
    },
    async count() {
      if (typeof spec.count === 'function') return spec.count();
      if (typeof spec.visible === 'function') return spec.visible() ? 1 : 0;
      return spec.count ?? (spec.visible ? 1 : 0);
    },
    async isVisible() {
      if (typeof spec.isVisible === 'function') return spec.isVisible();
      if (typeof spec.visible === 'function') return Boolean(spec.visible());
      if (spec.throwOnVisible) throw new Error('detached');
      return Boolean(spec.visible);
    },
    async isEnabled() {
      if (typeof spec.isEnabled === 'function') return spec.isEnabled();
      return spec.enabled !== false;
    },
    async isDisabled() {
      if (typeof spec.isDisabled === 'function') return spec.isDisabled();
      return Boolean(spec.disabled);
    },
    async getAttribute(name) {
      if (typeof spec.getAttribute === 'function') return spec.getAttribute(name);
      return spec.attrs?.[name] ?? null;
    },
    async click() {
      if (spec.onClick) return spec.onClick();
    },
    async innerText() {
      if (typeof spec.innerText === 'function') return spec.innerText();
      return spec.text ?? '';
    },
    async waitFor() {
      if (spec.onWaitFor) return spec.onWaitFor();
    },
    async evaluate(fn, arg) {
      if (spec.evaluate) return spec.evaluate(fn, arg);
      return null;
    },
  };
  return loc;
}

function makeMockPage({ url = 'https://www.linkedin.com/in/test', bodyText = '', locatorMap = {}, onGoto, onKeyPress } = {}) {
  let currentUrl = url;
  const page = {
    get _url() {
      return currentUrl;
    },
    set _url(v) {
      currentUrl = v;
    },
    url: () => currentUrl,
    async goto(target) {
      if (onGoto) {
        const next = await onGoto(target, page);
        if (typeof next === 'string') {
          currentUrl = next;
          return;
        }
      }
      currentUrl = target;
    },
    async waitForTimeout() {},
    async waitForSelector() {},
    async waitForLoadState() {},
    async evaluate() {},
    keyboard: {
      async press(key) {
        if (onKeyPress) onKeyPress(key);
      },
    },
    locator(selector) {
      if (selector === 'body') {
        return makeLocator({
          visible: true,
          innerText: () => (typeof bodyText === 'function' ? bodyText() : bodyText),
        });
      }
      const entry = typeof locatorMap === 'function' ? locatorMap(selector) : locatorMap[selector];
      return entry || makeLocator();
    },
  };
  return page;
}

test('selectors.findFirstVisible handles fallback order, detached errors, and miss timeout', async () => {
  const scope = {
    locator(sel) {
      if (sel === '.broken') return makeLocator({ count: 1, throwOnVisible: true });
      if (sel === '.hidden') return makeLocator({ count: 1, visible: false });
      if (sel === '.match') return makeLocator({ count: 1, visible: true, text: 'found' });
      return makeLocator();
    },
  };
  const found = await findFirstVisible(scope, ['.broken', '.hidden', '.match'], 100);
  assert.ok(found);
  assert.equal(await found.innerText(), 'found');

  const missed = await findFirstVisible(scope, ['.broken', '.hidden'], 50);
  assert.equal(missed, null);
});

test('checkpoint detects auth walls, checkpoints, captcha iframes, and loops until clean', async () => {
  assert.equal(isAuthGateUrl('https://www.linkedin.com/login'), true);
  assert.equal(isAuthGateUrl('https://www.linkedin.com/uas/login?foo=1'), true);
  assert.equal(isAuthGateUrl('https://www.linkedin.com/checkpoint/challenge/1'), true);
  assert.equal(isAuthGateUrl('https://www.linkedin.com/authwall'), true);
  assert.equal(isAuthGateUrl('https://www.linkedin.com/challenge/x'), true);
  assert.equal(isAuthGateUrl('https://www.linkedin.com/feed/'), false);
  assert.equal(isAuthGateUrl('not-a-url'), false);

  const loginPage = makeMockPage({ url: 'https://www.linkedin.com/login' });
  assert.equal((await detectCheckpoint(loginPage)).reason, 'login_required');

  const checkpointPage = makeMockPage({ url: 'https://www.linkedin.com/checkpoint/challenge/9' });
  assert.equal((await detectCheckpoint(checkpointPage)).reason, 'checkpoint_or_captcha');

  const captchaPage = makeMockPage({
    url: 'https://www.linkedin.com/feed',
    locatorMap: (sel) => (sel.includes('captcha') ? makeLocator({ visible: true }) : makeLocator()),
  });
  assert.equal((await detectCheckpoint(captchaPage)).reason, 'captcha_frame');

  // ensureAuthenticated loops twice until checkpoint clears
  let attempts = 0;
  const flakyPage = makeMockPage({ url: 'https://www.linkedin.com/checkpoint/challenge/1' });
  await ensureAuthenticated(flakyPage, {
    signal: new AbortController().signal,
    requestManualAttention: async () => {
      attempts++;
      if (attempts === 2) flakyPage._url = 'https://www.linkedin.com/feed';
    },
  });
  assert.equal(attempts, 2);

  // Already aborted signal exits immediately with AbortError
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(
    () => ensureAuthenticated(loginPage, { signal: aborted.signal, requestManualAttention: async () => {} }),
    { name: 'AbortError' }
  );
});

test('delay helpers cover zero, pre-aborted, full ticks, and randomIntInclusive bounds', async () => {
  assert.equal(randomIntInclusive(5, 5), 5);
  const val = randomIntInclusive(10, 2); // swapped args
  assert.ok(val >= 2 && val <= 10);

  await interruptibleDelay(0, new AbortController().signal);

  const pre = new AbortController();
  pre.abort();
  await assert.rejects(() => interruptibleDelay(3, pre.signal), { name: 'AbortError' });

  const ticks = [];
  await interruptibleDelay(1, new AbortController().signal, (rem, total) => ticks.push([rem, total]));
  assert.deepEqual(ticks, [[1, 1]]);
});

test('search helpers cover aliases, quotes, between-field AND/OR, and card company extraction', () => {
  const geoAlias = buildSearchQuery({
    company: 'Google',
    location: 'Bangalore',
    role: 'SDE',
    mode: 'AND',
  });
  assert.deepEqual(geoAlias.geoUrns, ['100811329', '105214831']);
  assert.deepEqual(geoAlias.companyIds, ['1441']);
  assert.equal(geoAlias.keywords, '"SDE"');

  const quotedRole = buildSearchQuery({
    company: 'FooCorp',
    location: 'Austin',
    role: 'Staff "Eng"',
    mode: 'AND',
  });
  assert.equal(quotedRole.keywords, '"FooCorp" AND "Austin" AND "Staff Eng"');

  const singleOr = buildSearchQuery({ company: 'Stripe', mode: 'OR' });
  assert.equal(singleOr.keywords, '"Stripe"');

  assert.equal(extractCompanyFromCard('SWE', 'Past: Engineer at Meta'), '');
  assert.equal(extractCompanyFromCard('SWE', 'Summary: loves Google'), '');
  assert.equal(extractCompanyFromCard('Senior Dev at Acme Corp', ''), 'Acme Corp');
  assert.equal(extractCompanyFromCard('Ex-Meta | Lead @ Stripe', ''), 'Stripe');
});

test('runSearchFetch covers pagination, aria-disabled stop, dedup, LinkedIn Member skip, and abort', async () => {
  let pageNum = 1;
  const pageCards = {
    1: [
      { name: 'LinkedIn Member', href: '/search/results/people/', headline: 'Hidden', location: '', snippet: '' },
      { name: 'Alice', href: 'https://in.linkedin.com/in/Alice-One/?trk=1', headline: 'SWE at Google', location: 'Hyd', snippet: '' },
      { name: 'Alice Dup', href: '/in/alice-one/', headline: 'SWE at Google', location: 'Hyd', snippet: '' },
    ],
    2: [
      { name: 'Bob', href: '/in/bob-two/', headline: 'Eng', location: 'Hyd', snippet: 'Current: Eng at Meta' },
    ],
  };

  const makeCardsLocator = () => {
    const list = pageCards[pageNum] || [];
    return makeLocator({
      count: () => list.length,
      nth: (i) =>
        makeLocator({
          evaluate: async () => {
            const c = list[i];
            return c.name === 'LinkedIn Member' ? null : c;
          },
        }),
    });
  };

  const events = [];
  const page = makeMockPage({
    url: 'https://www.linkedin.com/search/results/people/',
    locatorMap: (sel) => {
      if (sel === '[role="listitem"]') return makeCardsLocator();
      if (sel.includes('Next')) {
        return makeLocator({
          visible: true,
          disabled: false,
          attrs: { 'aria-disabled': pageNum === 2 ? 'true' : 'false' },
          onClick: () => {
            pageNum = 2;
          },
        });
      }
      return makeLocator();
    },
  });

  const res = await runSearchFetch(
    page,
    { company: 'Google', mode: 'AND', maxFetch: 5 },
    {
      signal: new AbortController().signal,
      emit: (e, d) => events.push([e, d]),
      requestManualAttention: async () => {},
    }
  );
  assert.equal(res.profiles.length, 2);
  assert.equal(res.profiles[0].profileUrl, 'https://www.linkedin.com/in/alice-one');
  assert.equal(res.profiles[1].company, 'Meta');
  assert.equal(events.length, 2);

  // Stop immediately at maxFetch = 1
  pageNum = 1;
  const limited = await runSearchFetch(
    page,
    { company: 'Google', mode: 'AND', maxFetch: 1 },
    { signal: new AbortController().signal, emit: () => {}, requestManualAttention: async () => {} }
  );
  assert.equal(limited.profiles.length, 1);

  // Page 1 has raw cards, all skipped (e.g. Pending / 1st-degree) -> must advance to Page 2
  let skipPageNum = 1;
  const skipPageData = {
    1: [{ name: 'PendingUser', href: '/in/pending-user/' }],
    2: [{ name: 'FreshTwo', href: '/in/fresh-two/', headline: 'SWE at Google', location: 'Hyd', snippet: '' }],
  };
  const skipPage = makeMockPage({
    url: 'https://www.linkedin.com/search/results/people/',
    locatorMap: (sel) => {
      if (sel === '[role="listitem"]') {
        const list = skipPageData[skipPageNum] || [];
        return makeLocator({
          count: () => list.length,
          nth: (i) =>
            makeLocator({
              evaluate: async () => (list[i].name === 'PendingUser' ? null : list[i]),
            }),
        });
      }
      if (sel.includes('Next')) {
        return makeLocator({
          visible: true,
          disabled: false,
          attrs: { 'aria-disabled': skipPageNum === 2 ? 'true' : 'false' },
          onClick: () => {
            skipPageNum = 2;
          },
        });
      }
      return makeLocator();
    },
  });
  const afterSkip = await runSearchFetch(
    skipPage,
    { company: 'Google', mode: 'AND', maxFetch: 5 },
    { signal: new AbortController().signal, emit: () => {}, requestManualAttention: async () => {} }
  );
  assert.equal(afterSkip.profiles.length, 1);
  assert.equal(afterSkip.profiles[0].profileUrl, 'https://www.linkedin.com/in/fresh-two');

  // Pre-aborted signal throws AbortError
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    () =>
      runSearchFetch(
        page,
        { company: 'Google', mode: 'AND', maxFetch: 5 },
        { signal: ac.signal, emit: () => {}, requestManualAttention: async () => {} }
      ),
    { name: 'AbortError' }
  );
});

test('runConnectBatch covers all 7 REQ-F09 states, checkpoint return, rate_limited halt, and error recovery', async () => {
  const scenarios = [
    {
      slug: 'direct-swn',
      setup: () => {
        let modalVisible = true;
        return {
          bodyText: '',
          locatorMap: (sel) => {
            if (sel.includes('Invite ')) return makeLocator({ visible: true, onClick: () => {} });
            if (sel.includes('artdeco-modal')) return makeLocator({ visible: () => modalVisible });
            if (sel.includes('Send without a note')) {
              return makeLocator({
                visible: true,
                enabled: true,
                onClick: () => { modalVisible = false; },
              });
            }
            return makeLocator();
          },
        };
      },
      expectedState: 'sent',
    },
    {
      slug: 'direct-send-generic',
      setup: () => {
        let modalVisible = true;
        return {
          bodyText: '',
          locatorMap: (sel) => {
            if (sel.includes('Invite ')) return makeLocator({ visible: true });
            if (sel.includes('artdeco-modal')) return makeLocator({ visible: () => modalVisible });
            if (sel.includes('Send now')) {
              return makeLocator({ visible: true, enabled: true, onClick: () => { modalVisible = false; } });
            }
            return makeLocator();
          },
        };
      },
      expectedState: 'sent',
    },
    {
      slug: 'no-modal-becomes-pending',
      setup: () => {
        let clicked = false;
        return {
          bodyText: '',
          locatorMap: (sel) => {
            if (sel.includes('Pending')) return makeLocator({ visible: () => clicked });
            if (sel.includes('Invite ')) return makeLocator({ visible: true, onClick: () => { clicked = true; } });
            return makeLocator();
          },
        };
      },
      expectedState: 'sent',
    },
    {
      slug: 'more-menu-connect',
      setup: () => {
        let modalVisible = true;
        return {
          bodyText: '',
          locatorMap: (sel) => {
            if (sel.includes('More actions')) return makeLocator({ visible: true });
            if (sel.includes('[role="menu"]')) return makeLocator({ visible: true });
            if (sel.includes('[role="menuitem"]')) return makeLocator({ visible: true });
            if (sel.includes('artdeco-modal')) return makeLocator({ visible: () => modalVisible });
            if (sel.includes('Send without a note')) {
              return makeLocator({ visible: true, enabled: true, onClick: () => { modalVisible = false; } });
            }
            return makeLocator();
          },
        };
      },
      expectedState: 'sent',
    },
    {
      slug: 'already-pending',
      setup: () => ({
        bodyText: '',
        locatorMap: (sel) => (sel.includes('Pending') ? makeLocator({ visible: true }) : makeLocator()),
      }),
      expectedState: 'already_pending',
    },
    {
      slug: 'first-degree-connected',
      setup: () => ({
        bodyText: '',
        locatorMap: (sel) => {
          if (sel.includes('Message ')) return makeLocator({ visible: true });
          if (sel.includes('More actions')) return makeLocator({ visible: true });
          if (sel.includes('[role="menu"]')) return makeLocator({ visible: true });
          if (sel.includes('Remove connection')) return makeLocator({ visible: true });
          return makeLocator();
        },
      }),
      expectedState: 'already_connected',
    },
    {
      slug: 'email-required',
      setup: () => {
        let modalVisible = true;
        return {
          bodyText: '',
          locatorMap: (sel) => {
            if (sel.includes('Invite ')) return makeLocator({ visible: true });
            if (sel.includes('artdeco-modal')) return makeLocator({ visible: () => modalVisible, text: 'How do you know this member?' });
            if (sel.includes('input[type="email"]')) return makeLocator({ visible: true });
            if (sel.includes('Dismiss')) return makeLocator({ visible: true, onClick: () => { modalVisible = false; } });
            return makeLocator();
          },
        };
      },
      expectedState: 'failed',
      expectedError: 'Email verification required',
    },
    {
      slug: 'unavailable-connect',
      setup: () => ({ bodyText: '', locatorMap: () => makeLocator() }),
      expectedState: 'failed',
      expectedError: 'Connect button unavailable',
    },
  ];

  for (const s of scenarios) {
    const cfg = s.setup();
    const scopedLoc = (selector) => {
      if (selector === 'main section:has(h1)') return makeLocator({ visible: true, locator: cfg.locatorMap });
      if (selector === '[role="menu"]:visible') {
        const menu = cfg.locatorMap(selector);
        return (menu.locator = cfg.locatorMap, menu);
      }
      if (selector.includes('artdeco-modal')) {
        const m = cfg.locatorMap(selector);
        return (m.locator = cfg.locatorMap, m);
      }
      return cfg.locatorMap(selector);
    };
    const page = makeMockPage({
      url: `https://www.linkedin.com/in/${s.slug}`,
      bodyText: cfg.bodyText,
      locatorMap: scopedLoc,
    });
    const persisted = [];
    const res = await runConnectBatch(
      page,
      { profiles: [{ profileUrl: `https://www.linkedin.com/in/${s.slug}`, name: s.slug }], minDelaySec: 0, maxDelaySec: 0 },
      {
        signal: new AbortController().signal,
        emit: () => {},
        requestManualAttention: async () => {},
        onProfileComplete: async (item) => persisted.push(item),
      }
    );
    assert.equal(res.status, 'completed', s.slug);
    assert.equal(persisted.length, 1, s.slug);
    assert.equal(persisted[0].state, s.expectedState, s.slug);
    if (s.expectedError) assert.equal(persisted[0].errorReason, s.expectedError, s.slug);
  }

  // Weekly limit halts immediately without calling onProfileComplete for the blocked profile
  const limitPage = makeMockPage({
    bodyText: "You've reached the weekly invitation limit",
    locatorMap: () => makeLocator(),
  });
  const persistedOnLimit = [];
  const limitRes = await runConnectBatch(
    limitPage,
    {
      profiles: [
        { profileUrl: 'https://www.linkedin.com/in/one', name: 'One' },
        { profileUrl: 'https://www.linkedin.com/in/two', name: 'Two' },
      ],
      minDelaySec: 0,
      maxDelaySec: 0,
    },
    {
      signal: new AbortController().signal,
      emit: () => {},
      requestManualAttention: async () => {},
      onProfileComplete: async (item) => persistedOnLimit.push(item),
    }
  );
  assert.equal(limitRes.status, 'rate_limited');
  assert.equal(persistedOnLimit.length, 0);

  // Navigation error on profile 1 logs failed and continues to profile 2
  let visitCount = 0;
  const errPage = makeMockPage({
    onGoto: (target) => {
      visitCount++;
      if (target.includes('/bad')) throw new Error('net::ERR_TIMED_OUT');
      return target;
    },
    locatorMap: () => makeLocator(),
  });
  const persistedErr = [];
  const errRes = await runConnectBatch(
    errPage,
    {
      profiles: [
        { profileUrl: 'https://www.linkedin.com/in/bad', name: 'Bad' },
        { profileUrl: 'https://www.linkedin.com/in/good', name: 'Good' },
      ],
      minDelaySec: 0,
      maxDelaySec: 0,
    },
    {
      signal: new AbortController().signal,
      emit: () => {},
      requestManualAttention: async () => {},
      onProfileComplete: async (item) => persistedErr.push(item),
    }
  );
  assert.equal(errRes.status, 'completed');
  assert.equal(visitCount, 2);
  assert.equal(persistedErr[0].state, 'failed');
  assert.equal(persistedErr[0].errorReason, 'net::ERR_TIMED_OUT');
  assert.equal(persistedErr[1].errorReason, 'Connect button unavailable');

  // Additional modal branches: rate_limited inside modal, already_pending inside modal,
  // unknown modal fallback, post-click rate_limited, and checkpoint landing on /feed redirects back.
  const modalCases = [
    {
      name: 'modal-rate-limited',
      modalText: "You've reached the weekly invitation limit",
      expectedRunStatus: 'rate_limited',
    },
    {
      name: 'modal-already-pending',
      modalText: 'Your invitation is pending',
      expectedState: 'already_pending',
    },
    {
      name: 'modal-unknown',
      modalText: 'Some unexpected dialog',
      expectedState: 'failed',
      expectedError: 'Send without a note button unavailable',
    },
  ];
  for (const mc of modalCases) {
    let modalVisible = true;
    const modalMap = (sel) => {
      if (sel.includes('Invite ')) return makeLocator({ visible: true });
      if (sel.includes('artdeco-modal')) return makeLocator({ visible: () => modalVisible, text: mc.modalText });
      if (sel.includes('Dismiss')) return makeLocator({ visible: true, onClick: () => { modalVisible = false; } });
      return makeLocator();
    };
    const p = makeMockPage({
      url: `https://www.linkedin.com/in/${mc.name}`,
      locatorMap: (sel) => {
        if (sel === 'main section:has(h1)') return makeLocator({ visible: true, locator: modalMap });
        if (sel.includes('artdeco-modal')) {
          const m = modalMap(sel);
          m.locator = modalMap;
          return m;
        }
        return modalMap(sel);
      },
    });
    const out = [];
    const r = await runConnectBatch(
      p,
      { profiles: [{ profileUrl: `https://www.linkedin.com/in/${mc.name}`, name: mc.name }], minDelaySec: 0, maxDelaySec: 0 },
      { signal: new AbortController().signal, emit: () => {}, requestManualAttention: async () => {}, onProfileComplete: async (x) => out.push(x) }
    );
    if (mc.expectedRunStatus) {
      assert.equal(r.status, mc.expectedRunStatus, mc.name);
      assert.equal(out.length, 0, mc.name);
    } else {
      assert.equal(out[0].state, mc.expectedState, mc.name);
      if (mc.expectedError) assert.equal(out[0].errorReason, mc.expectedError, mc.name);
    }
  }

  // Post-click rate limit toast
  let postClickLimit = false;
  let postModalVisible = true;
  const postMap = (sel) => {
    if (sel.includes('Invite ')) return makeLocator({ visible: true });
    if (sel.includes('artdeco-modal')) return makeLocator({ visible: () => postModalVisible });
    if (sel.includes('Send without a note')) {
      return makeLocator({
        visible: true,
        enabled: true,
        onClick: () => {
          postModalVisible = false;
          postClickLimit = true;
        },
      });
    }
    return makeLocator();
  };
  const postLimitPage = makeMockPage({
    bodyText: () => (postClickLimit ? "You've reached the weekly invitation limit" : ''),
    locatorMap: (sel) => {
      if (sel === 'main section:has(h1)') return makeLocator({ visible: true, locator: postMap });
      if (sel.includes('artdeco-modal')) {
        const m = postMap(sel);
        m.locator = postMap;
        return m;
      }
      return postMap(sel);
    },
  });
  const postOut = [];
  const postRes = await runConnectBatch(
    postLimitPage,
    { profiles: [{ profileUrl: 'https://www.linkedin.com/in/post-limit', name: 'PL' }], minDelaySec: 0, maxDelaySec: 0 },
    { signal: new AbortController().signal, emit: () => {}, requestManualAttention: async () => {}, onProfileComplete: async (x) => postOut.push(x) }
  );
  assert.equal(postRes.status, 'rate_limited');
  assert.equal(postOut.length, 0);

  // Checkpoint redirect to /feed navigates back to the target profile slug
  const visited = [];
  let authRedirectedOnce = false;
  const redirPage = makeMockPage({
    onGoto: (target) => {
      visited.push(target);
      if (!authRedirectedOnce) {
        authRedirectedOnce = true;
        return 'https://www.linkedin.com/login';
      }
      return target;
    },
    locatorMap: () => makeLocator(),
  });
  await runConnectBatch(
    redirPage,
    { profiles: [{ profileUrl: 'https://www.linkedin.com/in/target-slug', name: 'TS' }], minDelaySec: 0, maxDelaySec: 0 },
    {
      signal: new AbortController().signal,
      emit: () => {},
      requestManualAttention: async () => { redirPage._url = 'https://www.linkedin.com/feed'; },
      onProfileComplete: async () => {},
    }
  );
  assert.deepEqual(visited, [
    'https://www.linkedin.com/in/target-slug',
    'https://www.linkedin.com/in/target-slug',
  ]);

  // Abort mid-delay between two profiles stops before visiting profile 2
  const acDelay = new AbortController();
  const visitedAbort = [];
  const abortPage = makeMockPage({
    onGoto: (target) => { visitedAbort.push(target); return target; },
    locatorMap: () => makeLocator(),
  });
  const abortRes = await runConnectBatch(
    abortPage,
    {
      profiles: [
        { profileUrl: 'https://www.linkedin.com/in/first-p', name: 'First' },
        { profileUrl: 'https://www.linkedin.com/in/second-p', name: 'Second' },
      ],
      minDelaySec: 5,
      maxDelaySec: 5,
    },
    {
      signal: acDelay.signal,
      emit: (evt) => { if (evt === 'delay_tick') acDelay.abort(); },
      requestManualAttention: async () => {},
      onProfileComplete: async () => {},
    }
  );
  assert.equal(abortRes.status, 'aborted');
  assert.equal(visitedAbort.length, 1);

  // Real LinkedIn profile anchor (`/preload/custom-invite/?vanityName=...`) navigates directly
  // and clicks "Send without a note" even when no modal wrapper selector matches.
  const navUrls = [];
  let inviteBtnVisible = true;
  const inviteAnchorMap = (sel) => {
    if (sel.includes('/preload/custom-invite')) {
      return makeLocator({
        visible: true,
        attrs: { href: '/preload/custom-invite/?vanityName=ravi-shankar-96591821' },
      });
    }
    if (sel.includes('Send without a note')) {
      return makeLocator({
        visible: () => inviteBtnVisible,
        enabled: true,
        onClick: () => { inviteBtnVisible = false; },
      });
    }
    return makeLocator();
  };
  const preloadPage = makeMockPage({
    url: 'https://www.linkedin.com/in/ravi-shankar-96591821',
    onGoto: (target) => { navUrls.push(target); return target; },
    locatorMap: (sel) => {
      if (sel === 'main section:has(a[href*="/preload/custom-invite"])') {
        return makeLocator({ visible: true, locator: inviteAnchorMap });
      }
      return inviteAnchorMap(sel);
    },
  });
  const preloadOut = [];
  const preloadRes = await runConnectBatch(
    preloadPage,
    { profiles: [{ profileUrl: 'https://www.linkedin.com/in/ravi-shankar-96591821', name: 'Ravi Shankar' }], minDelaySec: 0, maxDelaySec: 0 },
    { signal: new AbortController().signal, emit: () => {}, requestManualAttention: async () => {}, onProfileComplete: async (x) => preloadOut.push(x) }
  );
  assert.equal(preloadRes.status, 'completed');
  assert.equal(preloadOut[0].state, 'sent');
  assert.deepEqual(navUrls, [
    'https://www.linkedin.com/in/ravi-shankar-96591821',
    'https://www.linkedin.com/preload/custom-invite/?vanityName=ravi-shankar-96591821',
  ]);
});

test('JobManager covers error handling, 404/409 guards, SSE replay, and close cleanup', async () => {
  const manager = new JobManager();

  assert.throws(() => manager.resumeJob('nope'), (e) => e.status === 404);
  assert.throws(() => manager.abortJob('nope'), (e) => e.status === 404);

  const { jobId } = manager.startJob({
    type: 'fetch',
    runner: async ({ emit }) => {
      for (let i = 0; i < 260; i++) emit('fetch_progress', { i });
      throw new Error('boom');
    },
  });

  await new Promise((r) => setTimeout(r, 30));
  assert.equal(manager.getActiveJobSummary(), null);

  // Replay buffer caps at 250 events and ends with job_done failed
  const written = [];
  let closeCb;
  const mockReq = { on: (evt, cb) => { if (evt === 'close') closeCb = cb; } };
  const mockRes = {
    setHeader() {},
    flushHeaders() {},
    write(chunk) { written.push(chunk); },
  };
  manager.subscribe(jobId, mockReq, mockRes);
  assert.equal(written.length, 250);
  assert.ok(written[written.length - 1].includes('event: job_done'));
  assert.ok(written[written.length - 1].includes('"status":"failed"'));
  closeCb();

  // Missing job returns 404 JSON
  let statusCode = 200;
  let body;
  manager.subscribe('missing', mockReq, {
    status(c) { statusCode = c; return this; },
    json(b) { body = b; return this; },
  });
  assert.equal(statusCode, 404);
  assert.equal(body.code, 'JOB_NOT_FOUND');

  // Resuming non-paused running job returns 409
  const active = manager.startJob({
    type: 'fetch',
    runner: async ({ signal }) => {
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    },
  });
  assert.throws(() => manager.resumeJob(active.jobId), (e) => e.status === 409 && e.code === 'JOB_NOT_PAUSED');
  assert.equal(manager.abortJob(active.jobId).status, 'aborting');
  await manager.abortActiveJob();
  assert.equal(manager.abortJob(active.jobId).status, 'idle');
});

test('deduplicateProfiles splits unseen, sent, accepted, later, skipped, failed, and filters invalid/dups', async () => {
  const originalFind = Profile.find;
  Profile.find = () => ({
    lean: async () => [
      { profileUrl: 'https://www.linkedin.com/in/sent-user', status: 'sent' },
      { profileUrl: 'https://www.linkedin.com/in/acc-user', status: 'accepted' },
      {
        _id: 'later1',
        profileUrl: 'https://www.linkedin.com/in/later-user',
        status: 'later',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        _id: 'skip1',
        profileUrl: 'https://www.linkedin.com/in/skip-user',
        status: 'skipped',
        skipNote: 'Recruiter',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        profileUrl: 'https://www.linkedin.com/in/fail-user',
        status: 'failed',
        errorReason: 'Email verification required',
      },
    ],
  });

  try {
    const empty = await deduplicateProfiles([]);
    assert.deepEqual(empty, {
      freshProfiles: [],
      previouslyLater: [],
      previouslySkipped: [],
      alreadySentCount: 0,
      totalScraped: 0,
    });

    const res = await deduplicateProfiles([
      { profileUrl: 'https://www.linkedin.com/company/google', name: 'Bad URL' },
      { profileUrl: 'https://in.linkedin.com/in/Fresh-User/', name: 'Fresh' },
      { profileUrl: '/in/fresh-user/', name: 'Fresh Dup' },
      { profileUrl: '/in/sent-user', name: 'Sent' },
      { profileUrl: '/in/acc-user', name: 'Acc' },
      { profileUrl: '/in/later-user', name: 'Later' },
      { profileUrl: '/in/skip-user', name: 'Skip' },
      { profileUrl: '/in/fail-user', name: 'Fail' },
    ]);

    assert.equal(res.totalScraped, 6);
    assert.equal(res.alreadySentCount, 2);
    assert.equal(res.previouslyLater.length, 1);
    assert.equal(res.previouslyLater[0].profileUrl, 'https://www.linkedin.com/in/later-user');
    assert.equal(res.previouslySkipped.length, 1);
    assert.equal(res.previouslySkipped[0].skipNote, 'Recruiter');
    assert.equal(res.freshProfiles.length, 2);
    assert.equal(res.freshProfiles[0].profileUrl, 'https://www.linkedin.com/in/fresh-user');
    assert.equal(res.freshProfiles[1].previousError, 'Email verification required');
  } finally {
    Profile.find = originalFind;
  }
});

test('classifyInviteModal covers unknown fallback', () => {
  assert.deepEqual(
    classifyInviteModal({ hasSendWithoutNote: false, hasSend: false, hasEmailInput: false, bodyText: 'weird dialog' }),
    { action: 'unknown', errorReason: 'Send without a note button unavailable' }
  );
});
