/**
 * Fetch flow against real Chromium. Result pages are local fixtures with invented people, shaped
 * like LinkedIn's cards: name link in a <p>, then headline and location rows.
 */
import '../../test-helpers/testEnv.js';
import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { launchFixtureBrowser } from '../../test-helpers/browser.js';
import { runSearchFetch } from '../../automation/search/search.js';

const ORIGIN = 'https://www.linkedin.com';
const RESULTS = '/search/results/people/';
const WAIT_SCALE = 0.05;

let fx;
before(async () => {
  fx = await launchFixtureBrowser();
});
after(() => fx.close());
beforeEach(() => {
  for (const key of Object.keys(fx.pages)) delete fx.pages[key];
  fx.requests.length = 0;
});

const html = (body) => `<!doctype html><title>Search | LinkedIn</title><main>${body}</main>`;

const cardHtml = ({ name, href, degree = '2nd', headline = 'Engineer', location = 'Pune', extra = '' }) => `
  <div role="listitem"><div>
    <p>${href ? `<a href="${href}">${name}</a>` : `<span>${name}</span>`} <span>• ${degree}</span></p>
    <div><p>${headline}</p></div><div><p>${location}</p></div>${extra}
  </div></div>`;

const asha = { name: 'Asha Verma', href: '/in/asha-verma/' };
const ben = { name: 'Ben Okoro', href: '/in/ben-okoro/' };
const chitra = { name: 'Chitra Rao', href: '/in/chitra-rao/' };
const friend = { name: 'Old Friend', href: '/in/old-friend/', degree: '1st' };

const pageNumber = (url) => Number(url.searchParams.get('page') || 1);

/** Server-rendered results: Next is a full page load with `page=N`, as in the offline app. */
const resultPages =
  (...pages) =>
  (url) => {
    const n = pageNumber(url);
    const next = new URL(url);
    next.searchParams.set('page', String(n + 1));
    const isLast = n >= pages.length;
    return html(`${(pages[n - 1] || []).map(cardHtml).join('')}
    <button aria-label="Next" ${isLast ? 'aria-disabled="true"' : ''}
      onclick="location.href='${next.pathname}${next.search}'">Next</button>`);
  };

async function run(params = {}, options = {}) {
  const progress = [];
  const pauses = [];
  const result = await runSearchFetch(
    options.page || fx.page,
    { role: 'Engineer', maxFetch: 50, ...params },
    {
      signal: options.signal,
      emit: (type, payload) => {
        if (type === 'fetch_progress') progress.push(payload);
        options.onProgress?.(payload);
      },
      requestManualAttention: async (issue) => {
        pauses.push(issue.reason);
        await options.onPause?.(issue);
      },
      waitScale: WAIT_SCALE,
    }
  );
  return { ...result, slugs: result.profiles.map((p) => p.profileUrl.split('/in/')[1]), progress, pauses };
}

const loads = () => fx.requests.map((r) => new URL(r)).filter((u) => u.pathname === RESULTS);

describe('reading result cards', () => {
  test('pages through results, skipping hidden members and repeated people', async () => {
    fx.pages[RESULTS] = resultPages(
      [
        { name: 'LinkedIn Member', href: '/search/results/people/' },
        {
          name: 'Asha Verma',
          href: 'https://in.linkedin.com/in/Asha-Verma/?trk=1',
          headline: 'SWE at Google',
          location: 'Hyderabad',
        },
        { name: 'Asha Verma', href: '/in/asha-verma/' },
      ],
      [{ ...ben, headline: 'Eng', extra: '<p>Current: Eng at Meta</p>' }]
    );

    const { profiles, slugs, progress } = await run();

    assert.deepEqual(slugs, ['asha-verma', 'ben-okoro']);
    assert.equal(profiles[0].profileUrl, `${ORIGIN}/in/asha-verma`);
    assert.deepEqual(
      [profiles[0].headline, profiles[0].location, profiles[0].company],
      ['SWE at Google', 'Hyderabad', 'Google']
    );
    assert.equal(profiles[1].company, 'Meta');
    assert.deepEqual(progress, [
      { collected: 1, target: 50, page: 1 },
      { collected: 2, target: 50, page: 2 },
    ]);
  });

  test('stops at the requested number of profiles', async () => {
    fx.pages[RESULTS] = resultPages([asha, ben], [chitra]);
    const { slugs } = await run({ maxFetch: 1 });
    assert.deepEqual(slugs, ['asha-verma']);
    assert.equal(loads().length, 1);
  });

  test('existing connections and pending invitations are skipped, and a page of only those is passed over', async () => {
    fx.pages[RESULTS] = resultPages(
      [friend, { ...ben, extra: '<button aria-label="Pending, click to withdraw">Pending</button>' }],
      [chitra]
    );
    const { slugs } = await run();
    assert.deepEqual(slugs, ['chitra-rao']);
  });

  test('a mutual connection is never collected in place of a hidden member', async () => {
    fx.pages[RESULTS] = resultPages([
      {
        name: 'LinkedIn Member',
        extra: '<div><p><a href="/in/old-friend/">Old Friend</a> is a mutual connection</p></div>',
      },
      asha,
    ]);
    const { slugs } = await run();
    assert.deepEqual(slugs, ['asha-verma']);
  });

  test('reads the verified badge, own photo and mutual connections from the right person', async () => {
    const img = (name) => `<img src="https://media.licdn.com/${name}.jpg">`;
    fx.pages[RESULTS] = resultPages([
      {
        ...asha,
        extra: `<svg id="verified-small"></svg>
          <div><ul role="presentation">${['m1', 'm2', 'm3', 'm4'].map((n) => `<li>${img(n)}</li>`).join('')}</ul>
          <p>Old Friend and 3 other mutual connections</p></div><figure>${img('asha')}</figure>`,
      },
      ben,
    ]);

    const { profiles } = await run();

    const [verified, plain] = profiles.map(({ avatarUrl, isVerified, mutualText, mutualAvatars }) => ({
      avatarUrl,
      isVerified,
      mutualText,
      mutualAvatars,
    }));
    assert.deepEqual(verified, {
      avatarUrl: 'https://media.licdn.com/asha.jpg',
      isVerified: true,
      mutualText: 'Old Friend and 3 other mutual connections',
      mutualAvatars: ['m1', 'm2', 'm3'].map((n) => `https://media.licdn.com/${n}.jpg`),
    });
    assert.deepEqual(plain, { avatarUrl: '', isVerified: false, mutualText: '', mutualAvatars: [] });
  });
});

describe('moving between pages', () => {
  // Results replaced in place some time after Next is clicked.
  for (const [title, onNext] of [
    ['waits for the next page when the first card is one it skips', ''],
    [
      'waits for the next page when the URL changes before the cards do',
      "history.pushState({}, '', '?page=' + (wanted + 1));",
    ],
  ]) {
    test(title, async () => {
      const pages = [[friend, asha], [ben], [chitra]].map((cards) => cards.map(cardHtml).join(''));
      fx.pages[RESULTS] = html(`<div id="list">${pages[0]}</div><button aria-label="Next" id="next">Next</button>
        <script>
          const pages = ${JSON.stringify(pages)};
          let n = 0;
          let loading;
          document.getElementById('next').onclick = () => {
            const wanted = ++n;
            ${onNext}
            // A second click replaces a load still in progress, as in any single-page app.
            clearTimeout(loading);
            loading = setTimeout(() => {
              document.getElementById('list').innerHTML = pages[wanted];
              document.getElementById('next').disabled = wanted === pages.length - 1;
            }, ${6000 * WAIT_SCALE});
          };
        </script>`);

      const { slugs } = await run();
      assert.deepEqual(slugs, ['asha-verma', 'ben-okoro', 'chitra-rao']);
    });
  }

  test('after a checkpoint between pages it continues on the page it was about to read', async () => {
    let blocked = true;
    const results = resultPages([asha], [ben], [chitra]);
    fx.pages[RESULTS] = (url) =>
      pageNumber(url) === 2 && blocked ? '<script>location.replace("/checkpoint/challenge")</script>' : results(url);
    fx.pages['/checkpoint/challenge'] = '<main>Verify it is you</main>';
    fx.pages['/feed/'] = html('<div role="listitem"><p><a href="/in/feed-author/">Feed Author</a></p></div>');

    const { slugs, pauses, query } = await run(
      {},
      {
        onPause: async () => {
          blocked = false;
          await fx.page.goto(`${ORIGIN}/feed/`);
        },
      }
    );

    assert.deepEqual(pauses, ['checkpoint_or_captcha']);
    assert.deepEqual(slugs, ['asha-verma', 'ben-okoro', 'chitra-rao']);
    assert.ok(loads().every((u) => u.searchParams.get('keywords') === query.keywords));
  });

  test('signing in at the start leads back to the search', async () => {
    let signedIn = false;
    const results = resultPages([asha]);
    fx.pages[RESULTS] = (url) => (signedIn ? results(url) : '<script>location.replace("/login")</script>');
    fx.pages['/login'] = '<main>Sign in</main>';
    fx.pages['/feed/'] = html('<div role="listitem"><p><a href="/in/feed-author/">Feed Author</a></p></div>');

    const { slugs, pauses } = await run(
      {},
      {
        onPause: async () => {
          signedIn = true;
          await fx.page.goto(`${ORIGIN}/feed/`);
        },
      }
    );
    assert.deepEqual(pauses, ['login_required']);
    assert.deepEqual(slugs, ['asha-verma']);
  });

  test('people on another page are not collected when LinkedIn will not open the search', async () => {
    fx.pages[RESULTS] = '<script>location.replace("/feed/")</script>';
    fx.pages['/feed/'] = html(cardHtml({ name: 'Feed Author', href: '/in/feed-author/' }));
    await assert.rejects(run(), /did not open the search results/);
  });
});

describe('stopping early', () => {
  test('Stop keeps the profiles collected so far', async () => {
    fx.pages[RESULTS] = resultPages([asha], [ben], [chitra]);
    const controller = new AbortController();
    const { slugs, stopReason } = await run(
      {},
      { signal: controller.signal, onProgress: ({ page }) => page === 2 && controller.abort() }
    );
    assert.deepEqual(slugs, ['asha-verma', 'ben-okoro']);
    assert.equal(stopReason, 'aborted');
  });

  test('Stop before anything is collected reports an aborted fetch', async () => {
    fx.pages[RESULTS] = resultPages([asha]);
    const already = new AbortController();
    already.abort();
    await assert.rejects(run({}, { signal: already.signal }), { name: 'AbortError' });

    fx.pages[RESULTS] = '<script>location.replace("/login")</script>';
    fx.pages['/login'] = '<main>Sign in</main>';
    const duringLogin = new AbortController();
    await assert.rejects(run({}, { signal: duringLogin.signal, onPause: () => duringLogin.abort() }), {
      name: 'AbortError',
    });
  });

  test('closing the window is an error when nothing was collected, and keeps what was', async () => {
    fx.pages[RESULTS] = resultPages([friend], [ben]);
    const first = await fx.context.newPage();
    await assert.rejects(run({}, { page: first, onProgress: () => void first.close() }), /window was closed/);

    fx.pages[RESULTS] = resultPages([asha], [ben]);
    const second = await fx.context.newPage();
    const { slugs, stopReason } = await run({}, { page: second, onProgress: () => void second.close() });
    assert.deepEqual(slugs, ['asha-verma']);
    assert.equal(stopReason, 'window_closed');
  });

  test('closing the window while a results page loads is reported the same way', async () => {
    /** A new window that closes itself during the results load numbered `nth`. */
    const closingOnLoad = async (nth) => {
      const page = await fx.context.newPage();
      let count = 0;
      await page.route(`**${RESULTS}**`, async (route) => {
        count += 1;
        if (count === nth) await page.close();
        else await route.fallback();
      });
      return page;
    };

    await assert.rejects(run({}, { page: await closingOnLoad(1) }), /window was closed/);

    // A security check on the way to page 2 makes the search open that page again.
    const results = resultPages([asha], [ben]);
    fx.pages[RESULTS] = (url) =>
      pageNumber(url) === 1 ? results(url) : '<script>location.replace("/checkpoint/challenge")</script>';
    fx.pages['/checkpoint/challenge'] = html('Quick check');
    fx.pages['/feed/'] = html('Feed');
    const page = await closingOnLoad(3);
    const { slugs, stopReason } = await run({}, { page, onPause: () => page.goto(`${ORIGIN}/feed/`) });
    assert.deepEqual(slugs, ['asha-verma']);
    assert.equal(stopReason, 'window_closed');
  });

  test('when LinkedIn will not go on, what was collected is kept and the search is not reported as finished', async () => {
    const results = resultPages([asha], [ben]);
    fx.pages[RESULTS] = (url) => (pageNumber(url) === 1 ? results(url) : '<script>location.replace("/feed/")</script>');
    fx.pages['/feed/'] = html(cardHtml({ name: 'Feed Author', href: '/in/feed-author/' }));
    const { slugs, stopReason } = await run();
    assert.deepEqual(slugs, ['asha-verma']);
    assert.equal(stopReason, 'interrupted');
  });
});

describe('Current companies filter', () => {
  /** Company picker offering `options`; applying one reloads the results with its facet. */
  const withPicker = (options) => (url) => {
    const facet = url.searchParams.get('currentCompany');
    const people = facet
      ? [{ name: `Works at ${facet}`, href: `/in/at-${facet}/` }]
      : url.searchParams.get('keywords')?.includes('Meta')
        ? [{ name: 'Keyword Match', href: '/in/keyword-match/' }]
        : [];
    return html(`<button onclick="document.getElementById('picker').hidden = false">Current companies</button>
      <div id="picker" hidden><input placeholder="Add a company"><div role="listbox">
        ${options.map(([label, id]) => `<div role="option" onclick="window.picked='${id}'"><div>${label}</div><div>Company • Software</div></div>`).join('')}
      </div><button onclick="location.search += '&currentCompany=' + window.picked">Show results</button></div>
      ${people.map(cardHtml).join('')}`);
  };

  const cases = [
    [
      'picks the exact company, not one listed above it',
      [
        ['Metabase', 'metabase'],
        ['Meta', 'meta'],
      ],
      'at-meta',
    ],
    [
      'accepts the registered name of the same company',
      [
        ['Metabase', 'metabase'],
        ['Meta Pvt. Ltd.', 'meta-ltd'],
      ],
      'at-meta-ltd',
    ],
    [
      'falls back to keywords rather than filter by a different company',
      [
        ['Metabase', 'metabase'],
        ['Bright Meta Labs', 'labs'],
      ],
      'keyword-match',
    ],
  ];
  for (const [title, options, expected] of cases) {
    test(title, async () => {
      fx.pages[RESULTS] = withPicker(options);
      const { slugs } = await run({ company: 'Meta' });
      assert.deepEqual(slugs, [expected]);
    });
  }
});
