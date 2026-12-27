/**
 * Connections sync reader (REQ-F21): how far a list is read, and what proves that an invitation is gone.
 * The pages it reads are in test-helpers/syncPages.js.
 */
import '../test-helpers/testEnv.js';
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  SENT,
  CONNECTIONS,
  WAIT_SCALE,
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
  NO_INVITATIONS,
  NO_CONNECTIONS,
  CHANGED,
  strangers,
  person,
  people,
  ids,
  sync,
  assertUnproven,
  afterReading,
  link,
  list,
} from '../test-helpers/syncPages.js';

describe('rule 11: proof that an invitation is gone', () => {
  const datedRows = (days) => days.map((d, i) => connRow(strangers(days.length)[i], d));
  const range = (count, from = 0) => Array.from({ length: count }, (_, i) => from + i);

  test('dated, newest-first connections are read only as far back as needed', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = listPage([datedRows(range(12)), datedRows(range(12, 12))]);
    const result = await sync([person('asha-verma', { sentAt: daysAgo(5) })]);
    assert.deepEqual(result.notPendingIds, ids('asha-verma'));
    assert.deepEqual(result.connections, { status: 'partial', read: 12 });
    assert.deepEqual(clicks(), []);
  });

  // The button does nothing, so these lists never end. Dates count from noon; the invitation went out at two.
  const DEAD_BUTTON = '<button>Load more</button>';
  const fiveDaysAgoAtTwo = new Date(noon(5).getTime() + 2 * 60 * 60 * 1000);
  for (const [what, days, proven] of [
    ['ten rows that end two full days before the invitation', [...Array(9).fill(0), 7], true],
    ['ten rows that end one day before the invitation', [...Array(9).fill(0), 6], false],
    ['nine rows', [...Array(8).fill(0), 300], false],
  ]) {
    test(`${what} ${proven ? 'are proof' : 'prove nothing'} in an unfinished list`, async () => {
      fx.pages[SENT] = NO_INVITATIONS;
      fx.pages[CONNECTIONS] = listPage([datedRows(days)], { bottom: DEAD_BUTTON });
      const result = await sync([person('asha-verma', { sentAt: fiveDaysAgoAtTwo })]);
      assert.equal(result.connections.status, 'partial');
      assert.deepEqual(result.notPendingIds, proven ? ids('asha-verma') : []);
    });
  }

  test('an unreadable connections row withholds the proof by date', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = listPage([[row('ghost-row', '<p>Hello</p>'), ...datedRows(range(12))]], {
      bottom: DEAD_BUTTON,
    });
    assertUnproven(await sync(people('asha-verma')), 'asha-verma');
  });

  test('a list that never stops loading gives no proof by date', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = listPage([datedRows(range(12))], { bottom: '<div role="progressbar">…</div>' });
    assertUnproven(await sync(people('asha-verma')), 'asha-verma');
  });

  test('a page that changes language gives no proof by date', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = listPage([datedRows(range(12))], { bottom: DEAD_BUTTON });
    const candidates = [person('asha-verma'), person('ben-okoro', { sentAt: daysAgo(80) })];
    const change = () => {
      document.documentElement.lang = 'fr';
    };
    const result = await sync(candidates, { onEvent: afterReading(6, 'connections', change) });
    assertUnproven(result, 'asha-verma', 'ben-okoro');
  });

  test('running out of steps for an old invitation keeps the proof for a recent one', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    const older = strangers(12, 'older').map((slug, i) => [connRow(slug, 12 + i)]);
    fx.pages[CONNECTIONS] = listPage([datedRows(range(12)), ...older]);
    const candidates = [person('asha-verma'), person('ben-okoro', { sentAt: daysAgo(80) })];
    const result = await sync(candidates, { maxSteps: 12 });
    assert.equal(result.connections.status, 'partial');
    assert.deepEqual([result.notPendingIds, result.uncheckedIds], [ids('asha-verma'), ids('ben-okoro')]);
  });

  for (const [what, days, sentAt] of [
    ['dates out of order', [...range(6), 9, 7, ...range(6, 10)], daysAgo(5)],
    ['no known invitation date', range(14), null],
    ['only a few rows, whose order proves nothing', [1, 300], daysAgo(5)],
  ]) {
    test(`${what} means only a full read is proof`, async () => {
      fx.pages[SENT] = NO_INVITATIONS;
      const candidates = [person('asha-verma', { sentAt })];
      fx.pages[CONNECTIONS] = listPage([datedRows(days)], { bottom: '<button>Load more</button>' });
      const unfinished = await sync(candidates);
      assert.equal(unfinished.connections.status, 'partial');
      assertUnproven(unfinished, 'asha-verma');

      fx.pages[CONNECTIONS] = listPage([datedRows(days)]);
      const finished = await sync(candidates);
      assert.equal(finished.connections.status, 'complete');
      assert.deepEqual(finished.notPendingIds, ids('asha-verma'));
    });
  }

  test('one undated row among dated ones means there is no proof at all', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = listPage([datedRows([...range(6), null, ...range(6, 7)])]);
    const result = await sync([person('asha-verma', { sentAt: daysAgo(5) })]);
    assert.deepEqual(result.connections, { status: 'partial', read: 12 });
    assertUnproven(result, 'asha-verma');
  });

  test('an unfinished Sent list proves nothing, even with every connection read', async () => {
    fx.pages[SENT] = listPage([[sentRow('stranger-aa')]], { top: '<button>People (2)</button>' });
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    const result = await sync(people('asha-verma'));
    assert.deepEqual([result.invitations.status, result.connections.status], ['partial', 'complete']);
    assertUnproven(result, 'asha-verma');
  });
});

describe('rules 15 to 18: how far a list is read', () => {
  for (const [total, status] of [
    ['<h1>3 connections</h1>', 'partial'],
    ['<h1>1,234 connections</h1>', 'partial'],
    ['<h1>2+ connections</h1>', 'complete'],
    ['<h1>500+ connections</h1>', 'partial'],
    ['<h1>2 connections</h1><p>12 mutual connections</p>', 'complete'],
  ]) {
    test(`rule 15: two rows under ${total} is ${status}`, async () => {
      fx.pages[SENT] = NO_INVITATIONS;
      fx.pages[CONNECTIONS] = listPage(
        [
          [
            row('stranger-aa', `<p>12 mutual connections</p>${message('stranger-aa')}`),
            row('stranger-ab', `${message('stranger-ab')}<p>77 connections</p>`),
          ],
        ],
        { top: total }
      );
      const result = await sync(people('asha-verma'));
      assert.deepEqual(result.connections, { status, read: 2 });
      assert.deepEqual(result.notPendingIds, status === 'complete' ? ids('asha-verma') : []);
    });
  }

  test('rule 15: rows that arrive late are waited for', async () => {
    fx.pages[SENT] = html(`<ul>${sentRow('stranger-aa')}</ul><div role="progressbar">…</div>`);
    const arrive = (html) => {
      document.querySelector('ul').insertAdjacentHTML('beforeend', html);
      document.querySelector('[role="progressbar"]').remove();
    };
    const result = await sync(people('asha-verma'), {
      onEvent: afterReading(6, 'invitations', arrive, sentRow('asha-verma')),
    });
    assert.deepEqual(result.states, { 'asha-verma': 'pending' });
  });

  test('rule 15: a total that was shown once still counts after it disappears', async () => {
    fx.pages[SENT] = listPage([[sentRow('stranger-aa'), sentRow('stranger-bb')]], { top: '<h1>People (5)</h1>' });
    fx.pages[CONNECTIONS] = listPage([[connRow('stranger-cc', 0)]], { top: '<h1>1 connection</h1>' });
    const hideTotal = () => document.querySelector('h1').remove();
    const result = await sync(people('asha-verma'), { onEvent: afterReading(1, 'invitations', hideTotal) });
    assertUnproven(result, 'asha-verma');
    assert.deepEqual(result.invitations, { status: 'partial', read: 2 });
  });

  test('rule 15: a page that has stopped drawing has not loaded the rest of its list', async () => {
    fx.pages[SENT] = html(
      `<h1>People</h1><ul>${sentRow('stranger-aa')}</ul>`,
      'window.requestAnimationFrame = () => 0;'
    );
    fx.pages[CONNECTIONS] = listPage([[connRow('stranger-bb', 0)]], { top: '<h1>1 connection</h1>' });
    const result = await sync(people('asha-verma'), { maxSteps: 7 });
    assertUnproven(result, 'asha-verma');
    assert.deepEqual(result.invitations, { status: 'partial', read: 1 });
  });

  test('rule 15: a list that is still loading when the sync gives up is unfinished', async () => {
    fx.pages[SENT] = html(`<ul>${sentRow('stranger-aa')}</ul><div role="progressbar">…</div>`);
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    const result = await sync(people('asha-verma'));
    assert.deepEqual(result.invitations, { status: 'partial', read: 1 });
    assertUnproven(result, 'asha-verma');
  });

  test('rule 15: reaching the step limit is not reaching the end', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = listPage(strangers(8).map((s, i) => [connRow(s, i)]));
    const result = await sync(people('asha-verma'), { maxSteps: 4 });
    const readings = result.events.filter(({ stage }) => stage === 'connections').slice(1);
    assert.equal(readings.length, 4);
    assert.deepEqual(result.connections, { status: 'partial', read: readings.at(-1).read });
    assert.ok(readings.at(-1).read < 8);
    assert.equal(result.stopReason, null);
    assertUnproven(result, 'asha-verma');
  });

  test('rule 16: Connections is not opened when everyone is still pending', async () => {
    fx.pages[SENT] = listPage([[sentRow('asha-verma'), sentRow('ben-okoro')], [sentRow('stranger-aa')]]);
    const result = await sync(people('asha-verma', 'ben-okoro'));
    assert.deepEqual(visits(), [SENT]);
    assert.deepEqual(clicks(), [], 'reading stops once everyone is found');
    assert.deepEqual(result.connections, { status: 'skipped', read: 0 });
    assert.deepEqual(result.uncheckedIds, []);
  });

  test('rule 14: people already "no longer pending" are updated when seen but never make a sync read further', async () => {
    const gone = (slug) => person(slug, { settled: true });
    fx.pages[SENT] = listPage([[sentRow('asha-verma'), sentRow('ben-okoro')], [sentRow('chitra-rao')]]);
    const result = await sync([person('asha-verma'), gone('ben-okoro'), gone('chitra-rao')]);
    assert.deepEqual(result.states, { 'asha-verma': 'pending', 'ben-okoro': 'pending' });
    assert.deepEqual(clicks(), []);
    assert.deepEqual([result.notPendingIds, result.uncheckedIds], [[], []]);
  });

  test('rule 14: with nobody else to look for, only the first screen of each list is read', async () => {
    fx.pages[SENT] = listPage([[sentRow('stranger-aa')], [sentRow('stranger-ab')]]);
    fx.pages[CONNECTIONS] = listPage([[connRow('asha-verma')], [connRow('stranger-ac')]]);
    const result = await sync([person('asha-verma', { settled: true }), person('ben-okoro', { settled: true })]);
    assert.deepEqual(result.states, { 'asha-verma': 'accepted' });
    assert.deepEqual(clicks(), []);
    assert.deepEqual([result.notPendingIds, result.uncheckedIds], [[], []]);
  });

  test('rule 17: every step is followed by a pause of 2 to 5 seconds', async (t) => {
    const waits = [];
    const realSetTimeout = globalThis.setTimeout;
    t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
      if (ms === 1000 * WAIT_SCALE) waits.push(ms);
      return realSetTimeout(fn, ms, ...args);
    });
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    const { events } = await sync(people('asha-verma'));
    // One timer per second of pause, and one pause after every reading but the last.
    const pauses = events.length - 3; // Each page also has an event for its opening.
    assert.ok(
      waits.length >= pauses * 2 && waits.length <= pauses * 5,
      `${waits.length} seconds over ${pauses} pauses`
    );
  });

  test('rule 18: two empty lists with a known message are complete', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    const result = await sync(people('asha-verma'));
    assert.deepEqual(
      [result.invitations, result.connections],
      [
        { status: 'complete', read: 0 },
        { status: 'complete', read: 0 },
      ]
    );
    assert.deepEqual(result.notPendingIds, ids('asha-verma'));
  });

  test('rule 18: with one unreadable page the other one still counts', async () => {
    fx.pages[SENT] = CHANGED;
    fx.pages[CONNECTIONS] = listPage([[connRow('asha-verma')]]);
    const first = await sync(people('asha-verma', 'ben-okoro'));
    assert.deepEqual(
      [first.invitations.status, first.connections.status, first.stopReason],
      ['unreadable', 'complete', null]
    );
    assert.deepEqual(first.states, { 'asha-verma': 'accepted' });
    assertUnproven(first, 'ben-okoro');

    fx.pages[SENT] = listPage([[sentRow('asha-verma')]]);
    // Rows with links but none of the known labels are an unknown layout too.
    fx.pages[CONNECTIONS] = listPage([[row('stranger-aa', '<button>Say hello</button>')]]);
    const second = await sync(people('asha-verma', 'ben-okoro'));
    assert.deepEqual(
      [second.invitations.status, second.connections.status, second.stopReason],
      ['complete', 'unreadable', null]
    );
    assert.deepEqual(second.states, { 'asha-verma': 'pending' });
    assertUnproven(second, 'ben-okoro');
  });

  test('rule 18: two unreadable pages stop the run', async () => {
    fx.pages[SENT] = CHANGED;
    fx.pages[CONNECTIONS] = CHANGED;
    const result = await sync(people('asha-verma'));
    assert.equal(result.stopReason, 'layout_not_recognised');
    assertUnproven(result, 'asha-verma');
  });

  test('a page that is not the list is never read, even if it shows people and Message buttons', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = '<script>location.replace("/feed/")</script>';
    fx.pages['/feed/'] = listPage([[connRow('asha-verma')]]);
    const result = await sync(people('asha-verma'));
    assert.deepEqual(result.saved, []);
    assert.equal(result.connections.status, 'unreadable');
    assertUnproven(result, 'asha-verma');
  });
});

describe('rule 15: when a list has really ended', () => {
  test('somebody called More is not a "show more" control', async () => {
    fx.pages[SENT] = list(
      sentRow('stranger-aa'),
      `<li><a href="/in/rohan-more/" aria-label="View Rohan More’s profile"><svg></svg></a><div>${link('rohan-more')}${withdraw('rohan-more')}</div></li>`
    );
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    const result = await sync(people('asha-verma'));
    assert.deepEqual(result.invitations, { status: 'complete', read: 2 });
    assert.deepEqual(result.notPendingIds, ids('asha-verma'));
  });

  test('a list ends at the bottom of the page, however long the way there from its last row', async () => {
    const late = sentRow('asha-verma');
    fx.pages[SENT] = html(
      `<ul id="list">${strangers(3)
        .map((slug) => sentRow(slug))
        .join('')}</ul><div style="height:9000px">Tips</div>`,
      `let late = ${JSON.stringify(late)};
      addEventListener('scroll', () => {
        if (innerHeight + scrollY < document.documentElement.scrollHeight - 5) return;
        document.getElementById('list').insertAdjacentHTML('beforeend', late);
        late = '';
      });`
    );
    const result = await sync(people('asha-verma'));
    assert.deepEqual(result.states, { 'asha-verma': 'pending' });
  });

  const twoSent = `${sentRow('stranger-aa')}${sentRow('stranger-ab')}`;

  const twelve = strangers(12).map((slug, i) => connRow(slug, i));
  const insertThird = (rowHtml) => {
    document.querySelectorAll('ul > li')[1].insertAdjacentHTML('afterend', rowHtml);
    document.querySelector('[role="progressbar"]')?.remove();
  };
  for (const [what, extra, reading] of [
    ['B1: while something is loading', '<div role="progressbar">…</div>', 1],
    ['B1: after loading for a while', '<div role="progressbar">…</div>', 5],
    ['B2: with no sign of loading', '', 1],
    ['B2: with no sign of loading, two readings later', '', 2],
  ]) {
    test(`${what}, a row that appears near the top is found although the dates go back far enough`, async () => {
      fx.pages[SENT] = NO_INVITATIONS;
      fx.pages[CONNECTIONS] = html(`<ul>${twelve.join('')}</ul>${extra}`);
      const result = await sync(people('asha-verma'), {
        onEvent: afterReading(reading, 'connections', insertThird, connRow('asha-verma', 1)),
      });
      assert.deepEqual(result.saved, [['asha-verma', 'accepted', noon(1)]]);
    });
  }

  test('B3: a placeholder between dated rows is filled in before anybody is ruled out', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = list(...twelve.slice(0, 2), '<li class="skeleton"><div></div></li>', ...twelve.slice(2));
    const fill = (rowHtml) => {
      document.querySelector('.skeleton').outerHTML = rowHtml;
    };
    const result = await sync(people('asha-verma'), {
      onEvent: afterReading(2, 'connections', fill, connRow('asha-verma', 1)),
    });
    assert.deepEqual(result.saved, [['asha-verma', 'accepted', noon(1)]]);
  });

  /** A list whose "Load more" is replaced by `after` once clicked. */
  const failing = (after, top = '') =>
    html(
      `${top}<ul>${twoSent}</ul><div id="foot"><button id="more">Load more</button></div>`,
      `more.addEventListener('click', () => { foot.innerHTML = ${JSON.stringify(after)}; });`
    );
  for (const [what, after, top] of [
    ['an error with "Try again"', '<p>Something went wrong</p><button>Try again</button>'],
    ['only the error text', '<p>Something went wrong</p>'],
    ['an error with "Retry"', '<p>Unable to load invitations.</p><button>Retry</button>'],
    ['only a "Retry" icon', '<button aria-label="Retry"><svg></svg></button>'],
    ['"Loading…"', '<p>Loading…</p>'],
    ['"Loading more results"', '<div><span>Loading more results</span></div>'],
    ['an error with "Refresh"', '<p>Couldn’t load more</p><button>Refresh</button>'],
    ['a long error', '<p>We could not load your invitations.</p>'],
    ['"Please refresh"', '<p>That took too long. Please refresh.</p>'],
    ['"Refresh the page"', '<p>Refresh the page to see more</p>'],
    ['"refresh this page"', '<p>To see more, refresh this page</p>'],
    ['"Try refreshing"', '<p>Try refreshing</p>'],
    [
      'a spinner, and fewer rows than the total',
      '<div class="spinner"><svg></svg></div>',
      '<button>People (5)</button>',
    ],
  ]) {
    test(`D1: a list that stops at ${what} has not ended`, async () => {
      fx.pages[SENT] = failing(after, top);
      fx.pages[CONNECTIONS] = NO_CONNECTIONS;
      const result = await sync(people('ben-okoro'));
      assert.deepEqual(clicks(), ['Load more']);
      assert.deepEqual(result.invitations, { status: 'partial', read: 2 });
      assertUnproven(result, 'ben-okoro');
    });
  }

  for (const [what, note] of [
    ['a row’s own words', sentRow('stranger-ac').replace('</li>', '<p>Loading docks, try again and again</p></li>')],
    ['a person’s headline', sentRow('stranger-ac').replace('</li>', '<p>Refresh Consulting</p></li>')],
  ]) {
    test(`${what} never count as loading`, async () => {
      fx.pages[SENT] = list(twoSent, note);
      fx.pages[CONNECTIONS] = NO_CONNECTIONS;
      const result = await sync(people('ben-okoro'));
      assert.deepEqual(result.invitations, { status: 'complete', read: 3 });
      assert.deepEqual(result.notPendingIds, ids('ben-okoro'));
    });
  }

  for (const [what, extra] of [
    ['a "Refresh suggestions" button', '<button>Refresh suggestions</button>'],
    ['a hint about refreshing', '<p>Suggestions refresh every day</p>'],
  ]) {
    test(`${what} does not count as loading`, async () => {
      fx.pages[SENT] = html(`<ul>${twoSent}</ul>${extra}`);
      fx.pages[CONNECTIONS] = NO_CONNECTIONS;
      const result = await sync(people('ben-okoro'));
      assert.deepEqual(result.invitations, { status: 'complete', read: 2 });
      assert.deepEqual(result.notPendingIds, ids('ben-okoro'));
    });
  }

  const append = (rowHtml) => document.querySelector('ul').insertAdjacentHTML('beforeend', rowHtml);
  test('D2: with no total shown, rows that arrive before the sixth quiet check are found', async () => {
    fx.pages[SENT] = failing('');
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    // Reading 1 clicks the button; 2 to 6 find nothing new.
    const result = await sync(people('ben-okoro'), {
      onEvent: afterReading(6, 'invitations', append, sentRow('ben-okoro')),
    });
    assert.deepEqual(result.saved, [['ben-okoro', 'pending']]);
  });

  const readings = ({ events }, stage) => events.filter((event) => event.stage === stage).length - 1;
  test('three quiet checks end a list whose total is reached, six end one without a total', async () => {
    fx.pages[SENT] = html(`<button>People (2)</button><ul>${twoSent}</ul>`);
    fx.pages[CONNECTIONS] = list(connRow('stranger-ac', 1), connRow('stranger-ad', 2));
    const result = await sync(people('ben-okoro'));
    assert.deepEqual([result.invitations.status, result.connections.status], ['complete', 'complete']);
    // The first reading brings the rows, so it is not a quiet one.
    assert.deepEqual([readings(result, 'invitations'), readings(result, 'connections')], [4, 7]);
  });

  test('dates that go back far enough need three quiet checks too', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = listPage([twelve, [connRow('later-row', 90)]]);
    const result = await sync(people('ben-okoro'));
    assert.deepEqual(result.notPendingIds, ids('ben-okoro'));
    assert.deepEqual([readings(result, 'connections'), clicks()], [4, []]);
  });

  const setMain = (body) => {
    document.querySelector('main').innerHTML = body;
  };
  const FAILED = '<p>Something went wrong</p><button>Try again</button>';
  for (const reading of [1, 3, 5]) {
    test(`G1: "People (0)" that turns into an error after reading ${reading} is not an empty list`, async () => {
      fx.pages[SENT] = html('<div><button>People (0)</button></div>');
      fx.pages[CONNECTIONS] = NO_CONNECTIONS;
      const result = await sync(people('ben-okoro'), {
        onEvent: afterReading(reading, 'invitations', setMain, FAILED),
      });
      assert.deepEqual(result.invitations, { status: 'unreadable', read: 0 });
      assertUnproven(result, 'ben-okoro');
    });
  }

  for (const [what, body] of [
    [
      'an error',
      '<h2>Something went wrong</h2><p>No connections found right now, please refresh</p><button>Refresh</button>',
    ],
    ['a longer message', '<p>No connections found right now</p>'],
    ['a search without results', '<p>No connections in common</p>'],
  ]) {
    test(`G2: ${what} that begins like an empty list is not one`, async () => {
      fx.pages[SENT] = NO_INVITATIONS;
      fx.pages[CONNECTIONS] = html(`<div>${body}</div>`);
      const result = await sync(people('ben-okoro'));
      assert.deepEqual(result.connections, { status: 'unreadable', read: 0 });
      assertUnproven(result, 'ben-okoro');
    });
  }

  for (const [stage, texts] of [
    [
      SENT,
      [
        'No sent invitations',
        'No pending invitations.',
        'You haven’t sent any invitations yet',
        'You have no sent invitations',
        'You don’t have any pending invitations',
        'People (0)',
      ],
    ],
    [
      CONNECTIONS,
      [
        'No connections',
        'No connections yet.',
        'You don’t have any connections yet',
        'You have no connections',
        '0 connections',
      ],
    ],
  ]) {
    for (const text of texts) {
      test(`"${text}" is an empty list`, async () => {
        fx.pages[SENT] = NO_INVITATIONS;
        fx.pages[CONNECTIONS] = NO_CONNECTIONS;
        fx.pages[stage] = html(`<div><p>${text}</p></div>`);
        const result = await sync(people('ben-okoro'));
        assert.deepEqual([result.invitations.status, result.connections.status], ['complete', 'complete']);
      });
    }
  }

  test('G3: rows that replace "0 connections" before the sixth check are found', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = html('<h1>0 connections</h1>');
    const result = await sync(people('ben-okoro'), {
      onEvent: afterReading(5, 'connections', setMain, `<h1>1 connection</h1><ul>${connRow('ben-okoro', 1)}</ul>`),
    });
    assert.deepEqual(result.saved, [['ben-okoro', 'accepted', noon(1)]]);
  });

  /** A window-scrolled list that draws only the rows near the screen and grows by `batch` per click. */
  const drawnNearby = (rows, { batch = 40, top = '' } = {}) =>
    html(
      `${top}<div id="h" style="position:relative"></div><button id="more" style="display:block">Load more</button>`,
      `const rows = ${JSON.stringify(rows)}; let loaded = ${batch};
     const draw = () => {
       const n = Math.min(loaded, rows.length), from = Math.max(0, Math.floor(scrollY / 60) - 2), to = Math.min(n, from + 18);
       h.style.height = n * 60 + 'px';
       h.innerHTML = rows.slice(from, to).map((r, i) =>
         '<div style="position:absolute;height:60px;overflow:hidden;top:' + (from + i) * 60 + 'px">' + r + '</div>').join('');
       if (loaded >= rows.length) more.remove();
     };
     addEventListener('scroll', draw); more.addEventListener('click', () => { loaded += ${batch}; draw(); }); draw();`
    );
  const eighty = strangers(80).map((slug, i) => (i === 25 ? 'asha-verma' : slug));
  for (const [what, page, body] of [
    ['E1: Sent, no total', SENT, drawnNearby(eighty.map((slug) => anonSent(slug)))],
    [
      'E2: Sent, total shown',
      SENT,
      drawnNearby(
        eighty.map((slug) => anonSent(slug)),
        { top: '<h1>People (80)</h1>' }
      ),
    ],
    [
      'E3: Connections, total shown',
      CONNECTIONS,
      drawnNearby(
        eighty.map((slug, i) => anonConn(slug, i)),
        { top: '<h1>80 connections</h1>' }
      ),
    ],
  ]) {
    test(`${what}: no row is skipped in a list that only draws the rows near the screen`, async () => {
      fx.pages[SENT] = NO_INVITATIONS;
      fx.pages[CONNECTIONS] = NO_CONNECTIONS;
      fx.pages[page] = body;
      const result = await sync(['asha-verma', 'ben-okoro'].map((slug) => person(slug, { sentAt: daysAgo(100) })));
      assert.deepEqual(Object.keys(result.states), ['asha-verma']);
      assert.deepEqual(result[page === SENT ? 'invitations' : 'connections'], { status: 'complete', read: 80 });
      assert.deepEqual(result.notPendingIds, ids('ben-okoro'));
    });
  }
});
