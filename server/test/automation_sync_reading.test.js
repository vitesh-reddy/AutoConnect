/**
 * Connections sync reader (REQ-F21): which pages are opened, what is clicked, what is saved, and how a sync stops.
 * The pages it reads are in test-helpers/syncPages.js.
 */
import '../test-helpers/testEnv.js';
import fs from 'node:fs';
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../config/env.js';
import { launchFixtureBrowser } from '../test-helpers/browser.js';
import { parseConnectedOn } from '../automation/sync/syncRules.js';
import {
  SENT,
  CONNECTIONS,
  LIST_PATHS,
  fx,
  daysAgo,
  noon,
  html,
  clicks,
  visits,
  row,
  withdraw,
  sentRow,
  message,
  connRow,
  listPage,
  anonSent,
  anonConn,
  scrollPage,
  NO_INVITATIONS,
  NO_CONNECTIONS,
  strangers,
  person,
  people,
  ids,
  sync,
  assertUnproven,
  atReading,
} from '../test-helpers/syncPages.js';

const LAYOUTS = {
  'a semantic list with a Load more button': {
    sent: (slugs) => listPage([slugs.slice(0, 3).map((s) => sentRow(s)), slugs.slice(3).map((s) => sentRow(s))]),
    connections: (slugs) => {
      const rows = slugs.map((s, i) => connRow(s, i));
      return listPage([rows.slice(0, 5), rows.slice(5, 9), rows.slice(9)], {
        top: `<h1>${slugs.length} connections</h1>`,
      });
    },
    clicks: ['Load more', 'Load more', 'Load more'],
  },
  'anonymous nested divs that load on scroll and drop rows': {
    sent: (slugs) => scrollPage(slugs.map(anonSent), { batch: 5, top: `<button>People (${slugs.length})</button>` }),
    connections: (slugs) => scrollPage(slugs.map((s, i) => anonConn(s, i))),
    clicks: [],
  },
};

describe('reading both lists', () => {
  for (const [layout, { sent, connections, clicks: expectedClicks }] of Object.entries(LAYOUTS)) {
    test(`rules 3, 5, 6, 9, 10, 11: ${layout} is read to its end`, async () => {
      const sentSlugs = [...strangers(8, 'sent'), 'asha-verma'];
      const connSlugs = strangers(24);
      connSlugs[20] = 'ben-okoro';
      fx.pages[SENT] = sent(sentSlugs);
      fx.pages[CONNECTIONS] = connections(connSlugs);

      const result = await sync([...people('asha-verma', 'ben-okoro'), person('chitra-rao', { sentAt: null })]);

      assert.deepEqual(result.saved, [
        ['asha-verma', 'pending'],
        ['ben-okoro', 'accepted', noon(20)],
      ]);
      assert.deepEqual(result.notPendingIds, ids('chitra-rao'));
      assert.deepEqual(result.uncheckedIds, []);
      assert.equal(result.stopReason, null);
      assert.deepEqual(result.invitations, { status: 'complete', read: 9 });
      assert.deepEqual(result.connections, { status: 'complete', read: 24 });
      assert.deepEqual(visits(), [SENT, CONNECTIONS], 'only the two list pages are opened');
      assert.deepEqual(clicks(), expectedClicks);
    });
  }

  test('rule 6: links are matched whatever their form, and never by name', async () => {
    fx.pages[SENT] = listPage([
      [
        sentRow('asha-verma', '/in/Asha-Verma/'),
        sentRow('jos%C3%A9-diaz', '/in/jos%C3%A9-diaz'),
        // Same name as a candidate, but perhaps somebody else.
        sentRow('ben-okoro', '/in/ben-okoro-9b1/'),
      ],
    ]);
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    const result = await sync(people('asha-verma', 'josé-diaz', 'ben-okoro', 'chitra-rao'));
    assert.deepEqual(Object.keys(result.states), ['asha-verma', 'josé-diaz']);
    assert.deepEqual(result.notPendingIds, ids('chitra-rao'));
  });

  test('rule 9: someone pending on the first page and connected on the second is accepted', async () => {
    fx.pages[SENT] = listPage([[sentRow('asha-verma')]]);
    fx.pages[CONNECTIONS] = listPage([[connRow('asha-verma', 0), connRow('stranger-aa', 1)]]);
    const result = await sync(people('asha-verma', 'ben-okoro'));
    assert.deepEqual(
      result.saved.map(([slug, state]) => [slug, state]),
      [
        ['asha-verma', 'pending'],
        ['asha-verma', 'accepted'],
      ]
    );
    assert.ok(result.saved[1][2] <= new Date(), 'acceptedAt is never in the future');
  });

  test('rule 9: a row without a usable date is accepted with no date', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = listPage([
      [connRow('asha-verma', null), row('ben-okoro', `<p>Connected 2 weeks ago</p>${message('ben-okoro')}`)],
    ]);
    const result = await sync(people('asha-verma', 'ben-okoro'));
    assert.deepEqual(result.saved, [
      ['asha-verma', 'accepted', null],
      ['ben-okoro', 'accepted', null],
    ]);
  });

  test('rule 9: Connected on dates are read in every supported format', () => {
    const now = new Date(2026, 11, 27, 9);
    const day = new Date(2026, 11, 20, 12);
    for (const text of ['December 20, 2026', 'Dec 20, 2026', '20 December 2026', 'dec. 20 2026']) {
      assert.deepEqual(parseConnectedOn(text, now), day, text);
    }
    assert.deepEqual(parseConnectedOn('December 27, 2026', now), now, 'noon today has not happened yet');
    for (const text of ['2 weeks ago', '12/20/2026', 'February 31, 2026', 'Smarch 2, 2026', '', undefined]) {
      assert.equal(parseConnectedOn(text, now), null, String(text));
    }
  });

  test('rule 24: progress reports the page, rows read and people settled', async () => {
    fx.pages[SENT] = listPage([[sentRow('asha-verma'), sentRow('stranger-aa')]]);
    fx.pages[CONNECTIONS] = listPage([[connRow('ben-okoro')]]);
    const { events } = await sync(people('asha-verma', 'ben-okoro'));
    assert.deepEqual(
      events.find((e) => e.read === 2),
      { type: 'sync_progress', stage: 'invitations', read: 2, settled: 1, total: 2 }
    );
    assert.deepEqual(events.at(-1), { type: 'sync_progress', stage: 'connections', read: 1, settled: 2, total: 2 });
  });
});

describe('REQ-F13: progress', () => {
  test('each page is announced with nothing read before it is opened', async () => {
    fx.pages[SENT] = listPage([[sentRow('asha-verma')]]);
    fx.pages[CONNECTIONS] = listPage([[connRow('ben-okoro')]]);
    const openings = [];
    const { events } = await sync(people('asha-verma', 'ben-okoro'), {
      onEvent: ({ stage, read, settled, total }) =>
        read === 0 && openings.push({ stage, settled, total, opened: visits().includes(LIST_PATHS[stage]) }),
    });
    assert.deepEqual(openings, [
      { stage: 'invitations', settled: 0, total: 2, opened: false },
      { stage: 'connections', settled: 1, total: 2, opened: false },
    ]);
    assert.deepEqual(new Set(events.flatMap(Object.keys)), new Set(['type', 'stage', 'read', 'settled', 'total']));
  });
});

describe('rule 5: clicks', () => {
  test('look-alikes next to the real pagination button are never clicked', async () => {
    const decoys = `
      <button class="t9">Withdraw</button><button class="t9">Remove</button><button class="t9">Message</button>
      <button class="t9">Connect</button><button class="t9">Follow</button>`;
    fx.pages[SENT] = listPage([[sentRow('stranger-aa'), sentRow('stranger-ab')], [sentRow('stranger-ac')]], {
      bottom: decoys,
      more: `${decoys}<button id="more" class="t9">Show more results</button>`,
    });
    fx.pages[CONNECTIONS] = listPage([[connRow('stranger-ad'), connRow('stranger-ae')], [connRow('stranger-af')]], {
      top: decoys,
      more: `${decoys}<button id="more" class="t9">Show more</button>`,
    });
    const result = await sync(people('asha-verma'));
    assert.deepEqual(clicks(), ['Show more results', 'Show more']);
    assert.equal(result.invitations.read, 3);
    assert.equal(result.connections.read, 3);
  });

  for (const [label, text] of [
    ['Load more connections', 'Load more'],
    ['', 'Load more connections'],
    ['', 'Show more connections'],
  ]) {
    test(`a real "${text}" button${label && ` labelled "${label}"`} is clicked, although its wording contains "connect"`, async () => {
      fx.pages[SENT] = NO_INVITATIONS;
      fx.pages[CONNECTIONS] = listPage([[connRow('stranger-aa'), connRow('stranger-ab')], [connRow('asha-verma')]], {
        more: `<button id="more"${label && ` aria-label="${label}"`}>${text}</button>`,
      });
      const result = await sync(people('asha-verma'));
      assert.deepEqual(clicks(), [label || text]);
      assert.deepEqual(result.states, { 'asha-verma': 'accepted' });
    });
  }

  for (const [what, button] of [
    [
      'a label that mentions withdrawing',
      '<button id="more" aria-label="Withdraw these and load more">Load more</button>',
    ],
    ['a tooltip that mentions removing', '<button id="more" title="Remove and continue">Load more</button>'],
    ['an icon that mentions messages', '<button id="more"><svg aria-label="Message everyone"></svg>Load more</button>'],
    [
      'a described-by note that mentions following',
      '<button id="more" aria-describedby="n">Load more</button><p id="n">Follow them all</p>',
    ],
    ['the role of a link', '<a id="more" href="#x">Load more</a>'],
    ['unknown wording', '<button id="more">See more people</button>'],
  ]) {
    test(`a button like "Load more" with ${what} is not clicked, and the list counts as unfinished`, async () => {
      fx.pages[SENT] = listPage([[sentRow('stranger-aa'), sentRow('asha-verma')], [sentRow('ben-okoro')]], {
        more: button,
      });
      fx.pages[CONNECTIONS] = NO_CONNECTIONS;
      const result = await sync(people('asha-verma', 'ben-okoro'));
      assert.deepEqual(clicks(), []);
      assert.deepEqual(result.states, { 'asha-verma': 'pending' });
      assert.equal(result.invitations.status, 'partial');
      assertUnproven(result, 'ben-okoro');
    });
  }

  test('"Show more" inside someone’s row belongs to that row', async () => {
    const note = (slug) => row(slug, `${withdraw(slug)}<p>Hello, we met at…</p><button>Show more</button>`);
    const outerNote = (slug) => `<div>${row(slug, withdraw(slug))}<p>Hello…</p><button>Show more</button></div>`;
    fx.pages[SENT] = listPage([[note('stranger-aa'), outerNote('stranger-ab'), sentRow('stranger-ac')]]);
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    const result = await sync(people('asha-verma'));
    assert.deepEqual(clicks(), []);
    assert.deepEqual(result.notPendingIds, ids('asha-verma'));
  });

  test('the only person on the page does not hide the pagination button', async () => {
    fx.pages[SENT] = listPage([[sentRow('stranger-aa')], [sentRow('asha-verma')]]);
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    const result = await sync(people('asha-verma', 'ben-okoro'));
    assert.deepEqual(clicks(), ['Load more']);
    assert.deepEqual(result.states, { 'asha-verma': 'pending' });
  });

  test('pages that forbid inline code are still read', async () => {
    fx.pages[SENT] =
      `<meta http-equiv="Content-Security-Policy" content="script-src 'none'">${listPage([[sentRow('asha-verma')]])}`;
    const result = await sync(people('asha-verma'));
    assert.deepEqual(result.states, { 'asha-verma': 'pending' });
  });
});

describe('rule 5: the page may change before the click lands', () => {
  const twoRows = `<ul>${sentRow('asha-verma')}${sentRow('stranger-aa')}</ul>`;
  /** Changes the page after the button was found, while the first person is being saved. */
  const changedAfterReading = async (change, more = '<button id="more">Load more</button>') => {
    fx.pages[SENT] = html(`${twoRows}<div id="wrap">${more}</div><p id="note">Withdraw them all</p>`);
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    return sync(people('asha-verma', 'ben-okoro'), {
      maxSteps: 3,
      onSave: () => fx.page.evaluate(change).then(() => true),
    });
  };

  test('a button that did not change is clicked', async () => {
    await changedAfterReading('0');
    assert.deepEqual(new Set(clicks()), new Set(['Load more']));
  });

  for (const [what, change] of [
    ['its text to Withdraw', 'more.textContent = "Withdraw"'],
    ['its text to Connect', 'more.textContent = "Connect"'],
    ['its text to something unknown', 'more.textContent = "Accept"'],
    ['its label', 'more.setAttribute("aria-label", "Withdraw all")'],
    ['its tooltip', 'more.title = "Remove all"'],
    ['the note that names it', 'more.setAttribute("aria-labelledby", "note")'],
    ['the note that describes it', 'more.setAttribute("aria-describedby", "note")'],
    ['its icon', 'more.insertAdjacentHTML("afterbegin", "<svg aria-label=\'Message everyone\'></svg>")'],
    ['its state to disabled', 'more.setAttribute("aria-disabled", "true")'],
    ['its state to busy', 'more.setAttribute("aria-busy", "true")'],
    [
      'into part of a form',
      'const button = more, form = document.createElement("form"); button.replaceWith(form); form.append(button)',
    ],
    ['into another button', 'wrap.innerHTML = "<button>Withdraw</button>"'],
    [
      'by a dialog that covers it',
      `document.body.insertAdjacentHTML('beforeend', '<div role="dialog" style="position:fixed;inset:0"><button style="width:100%;height:100%">Withdraw</button></div>')`,
    ],
    [
      'by a page of its own that covers it',
      `new Promise((onload) => document.body.append(Object.assign(document.createElement('iframe'), {
        onload,
        style: 'position:fixed;inset:0;width:100%;height:100%',
        srcdoc: \`<button style="position:fixed;inset:0;width:100%" onclick="parent.fetch('/__hit?Withdraw')">Withdraw</button>\`,
      })))`,
    ],
  ]) {
    test(`a button that changed ${what} is not clicked`, async () => {
      await changedAfterReading(change);
      assert.deepEqual(clicks(), []);
    });
  }

  test('the page gets no mouse event on which it could change the button before the click', async () => {
    const events = ['pointerover', 'mouseover', 'pointerdown', 'mousedown', 'pointerup', 'mouseup'];
    await changedAfterReading(
      `${JSON.stringify(events)}.forEach((name) => more.addEventListener(name, () => { more.textContent = 'Withdraw'; }))`
    );
    assert.deepEqual(new Set(clicks()), new Set(['Load more']));
  });

  for (const [what, path, body] of [
    ['a link to a profile', '/in/stranger-aa/', `${twoRows}<a role="button" href="/in/stranger-aa/">Load more</a>`],
    ['a link to the feed', '/feed/', `${twoRows}<a role="button" href="/feed/">Load more</a>`],
    ['inside a link', '/feed/', `${twoRows}<a href="/feed/"><span role="button">Load more</span></a>`],
    ['inside a form', '/withdraw-all/', `<form action="/withdraw-all/">${twoRows}<button>Load more</button></form>`],
    [
      'tied to a form elsewhere',
      '/withdraw-all/',
      `${twoRows}<form id="f" action="/withdraw-all/"></form><button form="f">Load more</button>`,
    ],
  ]) {
    test(`a "Load more" that is ${what} is not clicked, and the list counts as unfinished`, async () => {
      fx.pages[SENT] = html(body);
      fx.pages[path] = html('Another page');
      fx.pages[CONNECTIONS] = NO_CONNECTIONS;
      const result = await sync(people('ben-okoro'), { maxSteps: 12 });
      assert.deepEqual(clicks(), []);
      assert.ok(!visits().includes(path));
      assert.equal(result.invitations.status, 'partial');
      assertUnproven(result, 'ben-okoro');
    });
  }

  for (const [what, attribute] of [
    ['disabled', 'disabled'],
    ['marked disabled', 'aria-disabled="true"'],
    ['busy', 'aria-busy="true"'],
  ]) {
    test(`a ${what} button is not clicked, and the list counts as unfinished`, async () => {
      fx.pages[SENT] = html(`${twoRows}<button ${attribute}>Load more</button>`);
      fx.pages[CONNECTIONS] = NO_CONNECTIONS;
      const result = await sync(people('ben-okoro'));
      assert.deepEqual(clicks(), []);
      assertUnproven(result, 'ben-okoro');
    });
  }

  test('the page can be used normally after a click', async () => {
    fx.pages[SENT] = listPage([[sentRow('stranger-aa'), sentRow('stranger-ab')], [sentRow('asha-verma')]], {
      bottom: '<button id="other">Something else</button>',
    });
    await sync(people('asha-verma'));
    await fx.page.click('#other');
    assert.deepEqual(clicks(), ['Load more', 'Something else']);
  });

  test('a page that never reports its bottom can still be paged', async () => {
    fx.pages[SENT] = listPage([[sentRow('stranger-aa'), sentRow('stranger-ab')], [sentRow('asha-verma')]], {
      bottom: '<style>html { overflow: clip }</style><div style="height:3000px"></div>',
    });
    const result = await sync(people('asha-verma'));
    assert.deepEqual(result.states, { 'asha-verma': 'pending' });
  });
});

describe('rules 19 and 20: saving and stopping', () => {
  test('rule 19: each person is saved before the next step', async () => {
    fx.pages[SENT] = listPage([[sentRow('asha-verma')], [sentRow('ben-okoro')]]);
    const clicksAtSave = [];
    await sync(people('asha-verma', 'ben-okoro'), {
      onSave: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        clicksAtSave.push(clicks().length);
      },
    });
    assert.deepEqual(clicksAtSave, [0, 1]);
  });

  test('rule 19: someone whose record changed meanwhile counts as unchecked', async () => {
    fx.pages[SENT] = listPage([[sentRow('asha-verma'), sentRow('ben-okoro')]]);
    const result = await sync(people('asha-verma', 'ben-okoro'), { onSave: (id) => id !== 'id-asha-verma' });
    assertUnproven(result, 'asha-verma');
    assert.equal(result.events.at(-1).settled, 1);
  });

  test('rule 19: a person seen in several readings is saved once, also when their record changed', async () => {
    fx.pages[SENT] = listPage([[sentRow('asha-verma'), sentRow('ben-okoro')], [sentRow('stranger-aa')]]);
    const result = await sync(people('asha-verma', 'ben-okoro', 'chitra-rao'), {
      onSave: (id) => id !== 'id-asha-verma',
    });
    assert.ok(result.events.filter(({ stage, read }) => stage === 'invitations' && read > 0).length > 2);
    assert.deepEqual(result.saved, [
      ['asha-verma', 'pending'],
      ['ben-okoro', 'pending'],
    ]);
  });

  test('rule 20: Stop proves nobody gone, even when the dates already did', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    const rows = strangers(12).map((slug, i) => connRow(slug, i));
    fx.pages[CONNECTIONS] = listPage([rows], { bottom: '<button>Load more</button>' });
    const candidates = [person('asha-verma'), person('ben-okoro', { sentAt: daysAgo(80) })];
    const stopper = new AbortController();
    const result = await sync(candidates, {
      signal: stopper.signal,
      onEvent: atReading(5, 'connections', () => stopper.abort()),
    });
    assert.equal(result.stopReason, 'aborted');
    assertUnproven(result, 'asha-verma', 'ben-okoro');

    const unstopped = await sync(candidates);
    assert.deepEqual(unstopped.notPendingIds, ids('asha-verma'));
  });

  const stopCases = {
    'while the page opens': (stop) => ({ onEvent: atReading(0, 'connections', stop) }),
    'while reading': (stop) => ({ onEvent: atReading(1, 'connections', stop) }),
    'during a pause': (stop) => ({ onEvent: atReading(1, 'connections', () => setTimeout(stop, 2)) }),
  };
  for (const [when, options] of Object.entries(stopCases)) {
    test(`rule 20: Stop ${when} keeps what was found and proves nothing`, async () => {
      fx.pages[SENT] = listPage([[sentRow('asha-verma')]]);
      fx.pages[CONNECTIONS] = NO_CONNECTIONS;
      const stopper = new AbortController();
      const result = await sync(people('asha-verma', 'ben-okoro'), {
        signal: stopper.signal,
        ...options(() => stopper.abort()),
      });
      assert.equal(result.stopReason, 'aborted');
      assert.deepEqual(result.states, { 'asha-verma': 'pending' });
      assert.deepEqual(result.invitations, { status: 'complete', read: 1 });
      assert.equal(result.connections.status, 'partial');
      assertUnproven(result, 'ben-okoro');
    });
  }

  /** Page code that reports `what`, and holds the page until the report has been answered. */
  const tell = (what) =>
    `const request = new XMLHttpRequest(); request.open('GET', '/__hit?${what}', false); request.send();`;
  const freeze = `${tell('frozen')} while (true) {}`;
  const FROZEN = {
    'while it opens': html(`<ul>${sentRow('stranger-aa')}</ul>`, freeze),
    'while it is read': html(`<ul>${sentRow('stranger-aa')}</ul>`, `window.getComputedStyle = () => { ${freeze} };`),
    'after a scroll': html(
      `<ul>${strangers(80)
        .map((s) => sentRow(s))
        .join('')}</ul>`,
      `document.addEventListener('scroll', () => { ${freeze} }, true);`
    ),
    'by the click on Load more': html(
      `<ul>${sentRow('stranger-aa')}</ul><button onclick="${freeze}">Load more</button>`
    ),
  };
  for (const [when, body] of Object.entries(FROZEN)) {
    test(`rule 20: Stop ends the sync at once when the page froze ${when}`, async () => {
      const own = await launchFixtureBrowser();
      try {
        own.pages[SENT] = body;
        const stopper = new AbortController();
        let stoppedAt;
        const stop = () => {
          stoppedAt = performance.now();
          stopper.abort();
        };
        own.page.on('request', (request) => {
          // A moment later the sync is waiting for the page.
          if (request.url().includes('/__hit?frozen')) setTimeout(stop, 300);
        });
        const result = await sync(people('ben-okoro'), { page: own.page, signal: stopper.signal });
        assert.ok(stoppedAt, 'the page froze');
        assert.ok(performance.now() - stoppedAt < 500, 'a moment after Stop');
        assert.equal(result.stopReason, 'aborted');
        assertUnproven(result, 'ben-okoro');
      } finally {
        await own.browser.close();
      }
    });
  }

  // Each page tells when the sync is about to click.
  for (const [when, script] of [
    ['while the page scrolls', `Element.prototype.scrollBy = () => { ${tell('asked')} };`],
    ['just before the click', `Element.prototype.scrollIntoView = () => { ${tell('asked')} };`],
  ]) {
    test(`rule 20: Stop ${when} means the button is not clicked any more`, async () => {
      fx.pages[SENT] = html(`<ul>${sentRow('stranger-aa')}</ul><button>Load more</button>`, script);
      const stopper = new AbortController();
      const stopWhenAsked = (request) => request.url().includes('/__hit?asked') && stopper.abort();
      fx.page.on('request', stopWhenAsked);
      try {
        const result = await sync(people('ben-okoro'), { signal: stopper.signal });
        assert.equal(result.stopReason, 'aborted');
        await new Promise((resolve) => setTimeout(resolve, 200)); // The click would come after the sync has ended.
        assert.ok(clicks().includes('asked'));
        assert.ok(!clicks().includes('Load more'), 'no click after Stop');
      } finally {
        fx.page.off('request', stopWhenAsked);
      }
    });
  }

  for (const [when, reading] of [
    ['while a page opens', 0],
    ['while it is read', 1],
  ]) {
    test(`rule 20: a window closed ${when} keeps what was found and proves nothing`, async () => {
      const page = await fx.context.newPage();
      fx.pages[SENT] = listPage([[sentRow('asha-verma')]]);
      fx.pages[CONNECTIONS] = NO_CONNECTIONS;
      const result = await sync(people('asha-verma', 'ben-okoro'), {
        page,
        onEvent: atReading(reading, 'connections', () => page.close()),
      });
      assert.equal(result.stopReason, 'window_closed');
      assert.deepEqual(result.states, { 'asha-verma': 'pending' });
      assertUnproven(result, 'ben-okoro');
    });
  }

  test('rule 20: a failed save stops the run', async () => {
    fx.pages[SENT] = listPage([[sentRow('asha-verma'), sentRow('ben-okoro')]]);
    const result = await sync(people('asha-verma', 'ben-okoro'), {
      onSave: () => {
        throw new Error('database went away');
      },
    });
    assert.equal(result.stopReason, 'interrupted');
    assertUnproven(result, 'asha-verma', 'ben-okoro');
  });

  const LOGIN = '<script>location.replace("/login")</script>';
  /** Signing in leaves the browser on the feed, as it does for real. */
  const signIn = (path, body) => async () => {
    fx.pages[path] = body;
    fx.pages['/feed/'] = listPage([[connRow('ben-okoro')]]);
    await fx.page.goto('https://www.linkedin.com/feed/');
  };

  test('REQ-F16: a login page at the start pauses, then the list is opened again', async () => {
    fx.pages[SENT] = LOGIN;
    fx.pages['/login'] = '<main>Sign in</main>';
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    const result = await sync(people('asha-verma', 'ben-okoro'), {
      onPause: signIn(SENT, listPage([[sentRow('asha-verma')]])),
    });
    assert.deepEqual(result.pauses, ['login_required']);
    assert.deepEqual(result.states, { 'asha-verma': 'pending' });
    assert.deepEqual(result.notPendingIds, ids('ben-okoro'));
  });

  test('REQ-F16: a login page left open by an earlier run does not pause the sync', async () => {
    fx.pages['/login'] = '<main>Sign in</main>';
    await fx.page.goto('https://www.linkedin.com/login');
    fx.pages[SENT] = listPage([[sentRow('asha-verma')]]);
    const result = await sync(people('asha-verma'), { onPause: () => assert.fail('paused on a leftover page') });
    assert.deepEqual(result.states, { 'asha-verma': 'pending' });
  });

  test('REQ-F16: a login page in the middle of a list resumes from the top and counts nobody twice', async () => {
    const first = [connRow('stranger-aa', 1), connRow('stranger-ab', 2)];
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages['/login'] = '<main>Sign in</main>';
    fx.pages[CONNECTIONS] = html(
      `<ul>${first.join('')}</ul><button onclick="location.href='/login'">Load more</button>`
    );
    const result = await sync(people('asha-verma', 'ben-okoro'), {
      onPause: signIn(CONNECTIONS, listPage([first, [connRow('asha-verma', 3)]])),
    });
    assert.deepEqual(result.pauses, ['login_required']);
    assert.deepEqual(result.states, { 'asha-verma': 'accepted' }, 'the feed is not read as a list');
    assert.deepEqual(result.connections, { status: 'complete', read: 3 });
    assert.deepEqual(result.notPendingIds, ids('ben-okoro'));
  });

  const twoSent = `<ul>${sentRow('stranger-aa')}${sentRow('stranger-ab')}</ul>`;
  const datedRows = strangers(12).map((slug, i) => connRow(slug, i));
  for (const [reasons, stage, body, options] of [
    [[], 'invitations', html(twoSent)],
    [['still loading'], 'invitations', html(`${twoSent}<div role="progressbar">…</div>`)],
    [['more pages offered'], 'invitations', html(`${twoSent}<button disabled>Load more</button>`)],
    [['read 2 of 5'], 'invitations', html(`<button>People (5)</button>${twoSent}`)],
    [
      ['not at the bottom', 'step limit'],
      'invitations',
      html(`${twoSent}<div style="height:3000px"></div>`),
      { maxSteps: 1 },
    ],
    [['step limit'], 'invitations', html(twoSent), { maxSteps: 2 }],
    [['no rows'], 'invitations', html('<p>We moved things around.</p>')],
    [['not the list page'], 'invitations', '<script>location.replace("/feed/")</script>'],
    [['not in English'], 'invitations', html(twoSent).replace('lang="en"', 'lang="fr"')],
    [['everybody found'], 'invitations', html(`<ul>${sentRow('ben-okoro')}</ul>`)],
    [
      ['past every invitation date'],
      'connections',
      html(`<ul>${datedRows.join('')}</ul><button disabled>Load more</button>`),
    ],
  ]) {
    test(`the log says why reading a list stopped (${reasons[0] ?? 'it ended'})`, async () => {
      fx.pages[SENT] = NO_INVITATIONS;
      fx.pages[CONNECTIONS] = NO_CONNECTIONS;
      fx.pages[LIST_PATHS[stage]] = body;
      fx.pages['/feed/'] = html('Home');
      const before = fs.readFileSync(env.logFile, 'utf8').length;
      await sync(people('ben-okoro'), options);
      const log = fs.readFileSync(env.logFile, 'utf8').slice(before);
      const key = { invitations: 'unfinishedInvitations', connections: 'unfinishedConnections' }[stage];
      assert.ok(log.includes(`"${key}":${JSON.stringify(reasons)}`), log);
    });
  }

  test('rule 4: nobody else’s name or link is logged or emitted', async () => {
    fx.pages[SENT] = listPage([[sentRow('secret-stranger'), sentRow('asha-verma')], [sentRow('secret-other')]]);
    fx.pages[CONNECTIONS] = listPage([[connRow('secret-friend'), row('secret-odd', '')]]);
    const { events } = await sync(people('asha-verma', 'ben-okoro'));
    const log = fs.readFileSync(env.logFile, 'utf8');
    assert.match(log, /sync/i);
    assert.doesNotMatch(log, /secret/i);
    assert.doesNotMatch(JSON.stringify(events), /secret/i);
  });
});
