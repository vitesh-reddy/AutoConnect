/**
 * Connections sync reader (REQ-F21): whose row it is, and what makes it a connection or an invitation.
 * The pages it reads are in test-helpers/syncPages.js.
 */
import '../test-helpers/testEnv.js';
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  SENT,
  CONNECTIONS,
  fx,
  longDate,
  noon,
  html,
  clicks,
  row,
  withdraw,
  sentRow,
  message,
  connected,
  connRow,
  suggestion,
  listPage,
  anonRow,
  scrollPage,
  NO_INVITATIONS,
  NO_CONNECTIONS,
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

describe('rule 7: whose row it is', () => {
  const dated = (days = 1) => `<p>Connected on ${longDate(days)}</p>`;
  const messageTo = (label) => `<button aria-label="${label}">Message</button>`;
  const li = (...parts) => `<li>${parts.join('')}</li>`;
  const div = (...parts) => `<div>${parts.join('')}</div>`;
  /** Reads `body` as the Connections page, with nobody on the Sent page. */
  const readConnections = (body, candidates = people('asha-verma', 'ben-okoro')) => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = body.startsWith('<!doctype') ? body : html(body);
    return sync(candidates);
  };

  const mutual = `<p>${link('asha-verma')} and 3 other mutual connections</p>`;
  for (const [what, page, body] of [
    [
      'A1: next to Message',
      CONNECTIONS,
      `<ul>${li(
        div(link('stranger-aa'), '<p>Engineer</p>', dated()),
        div(`<p>${link('asha-verma')} is a mutual connection</p>`, messageTo('Message Stranger Aa'))
      )}${connRow('stranger-ab')}</ul>`,
    ],
    [
      'A3: next to Withdraw',
      SENT,
      `<ul>${li(
        div(link('stranger-aa'), '<p>Engineer</p>'),
        div(mutual, withdraw('stranger-aa'))
      )}${sentRow('stranger-ab')}</ul>`,
    ],
    [
      'A4: next to the name',
      SENT,
      `<ul>${li(div(link('stranger-aa'), mutual), div(withdraw('stranger-aa')))}${sentRow('stranger-ab')}</ul>`,
    ],
    [
      'a link that holds the whole sentence',
      SENT,
      `<ul>${li(
        div(link('stranger-aa')),
        div(`<p>${link('asha-verma', 'Asha Verma is a mutual connection')}</p>`, withdraw('stranger-aa'))
      )}${sentRow('stranger-ab')}</ul>`,
    ],
    [
      'two names',
      SENT,
      `<ul>${li(
        div(link('stranger-aa')),
        div(`<p>${link('asha-verma')} and ${link('ben-okoro')} are mutual connections</p>`, withdraw('stranger-aa'))
      )}${sentRow('stranger-ab')}</ul>`,
    ],
  ]) {
    test(`a mutual connection named in somebody’s row is not that row’s person (${what})`, async () => {
      fx.pages[SENT] = NO_INVITATIONS;
      fx.pages[CONNECTIONS] = NO_CONNECTIONS;
      fx.pages[page] = html(body);
      const result = await sync(people('asha-verma', 'chitra-rao'));
      assert.deepEqual(result.saved, []);
      assert.deepEqual(result[page === SENT ? 'invitations' : 'connections'], { status: 'complete', read: 2 });
      // Being called a mutual connection is no proof that an invitation is gone.
      assert.deepEqual(result.notPendingIds, ids('chitra-rao'));
    });
  }

  const zoe = link('zoe-quill');
  for (const sentence of [
    `${zoe}, Asha Verma and 3 other mutual connections`,
    `${zoe}, Asha Verma and 3 others`,
    `${zoe}, Asha Verma and Ben Okoro are mutual connections`,
    `${zoe} &amp; 3 others`,
    `${zoe} and 3 more`,
    `<a href="/in/zoe-quill/"><img alt="Zoe Quill" src="data:,"></a> <span>${zoe} and 3 others</span>`,
  ]) {
    test(`the first name in "${sentence.replace(/<img.*?>/, '(picture)').replace(/<.*?>/g, '')}" is not the row’s person`, async () => {
      fx.pages[SENT] = list(
        li(div(link('stranger-aa')), div(`<p>${sentence}</p>`, '<button>Withdraw</button>')),
        sentRow('stranger-ab')
      );
      fx.pages[CONNECTIONS] = list(
        li('<span>LinkedIn Member</span>', `<p>${sentence}</p>`, dated(), '<button>Message</button>'),
        connRow('stranger-ac')
      );
      const result = await sync(people('zoe-quill', 'chitra-rao'));
      assert.deepEqual(result.saved, []);
      assert.deepEqual(result.invitations, { status: 'complete', read: 2 });
      assert.deepEqual(result.connections, { status: 'partial', read: 1 }, 'the row of a member without a link');
      assertUnproven(result, 'zoe-quill', 'chitra-rao');
    });
  }

  for (const [what, others] of [
    ['one other row', 1],
    ['many other rows', 4],
  ]) {
    test(`A2: a mutual connection in the row of a member without a link (${what})`, async () => {
      const hidden = li(
        '<div><span>LinkedIn Member</span></div>',
        `<p>${link('asha-verma')} and 3 others you know</p>`,
        dated(),
        '<button>Message</button>'
      );
      const result = await readConnections(
        `<ul>${hidden}${strangers(others)
          .map((s) => connRow(s))
          .join('')}</ul>`
      );
      assert.deepEqual(result.saved, []);
      assert.deepEqual(result.connections, { status: 'partial', read: others });
      assertUnproven(result, 'asha-verma', 'ben-okoro');
    });
  }

  for (const [what, afterLink] of [
    ['a degree', ' • 1st'],
    ['a badge', ' <span>Verified</span>'],
    ['a comma and a title', ', MBA'],
    ['a comma and more', ', PhD and 2 other degrees'],
    ['a headline', ' <span>Engineer and mutual funds adviser</span>'],
    ['a headline with "and"', ' and Partners'],
  ]) {
    test(`a name followed by ${what} is still that person’s row`, async () => {
      const result = await readConnections(
        `<ul>${li(`<p>${link('asha-verma')}${afterLink}</p>`, dated(2), message('asha-verma'))}${connRow('stranger-aa')}</ul>`
      );
      assert.deepEqual(result.saved, [['asha-verma', 'accepted', noon(2)]]);
      assert.deepEqual(result.notPendingIds, ids('ben-okoro'), 'every row was readable');
    });
  }

  test('a list inside each row belongs to that row', async () => {
    const card = (slug, ...parts) =>
      li(div(link(slug)), `<ul>${li('Engineer')}${parts.map((part) => li(part)).join('')}</ul>`);
    fx.pages[SENT] = list(card('asha-verma', withdraw('asha-verma')), card('stranger-aa', withdraw('stranger-aa')));
    fx.pages[CONNECTIONS] = list(
      card('ben-okoro', dated(2), message('ben-okoro')),
      card('stranger-ab', dated(3), message('stranger-ab'))
    );
    const result = await sync(people('asha-verma', 'ben-okoro', 'chitra-rao'));
    assert.deepEqual(result.saved, [
      ['asha-verma', 'pending'],
      ['ben-okoro', 'accepted', noon(2)],
    ]);
    assert.deepEqual(result.notPendingIds, ids('chitra-rao'), 'every row was readable');
  });

  test('a person and the evidence in separate items of a list prove nothing: they may be two rows', async () => {
    const card = (slug) => li(`<ul>${li(link(slug))}${li(dated(2))}${li(message(slug))}</ul>`);
    const result = await readConnections(list(card('asha-verma'), card('stranger-aa')));
    assert.deepEqual(result.saved, []);
    assertUnproven(result, 'asha-verma', 'ben-okoro');
  });

  const outer = (...sections) => `<ul>${sections.map((rows) => li('<h2>All</h2>', `<ul>${rows}</ul>`)).join('')}</ul>`;
  const roles = (body) =>
    body.replace(/<(\/?)(ul|li)\b/g, (_, end, tag) =>
      end ? '</div' : `<div role="${tag === 'ul' ? 'list' : 'listitem'}"`
    );
  const wrapped = (...rows) => roles(`<ul>${rows.map((one) => div(one)).join('')}</ul>`);
  const memberRow = li(div('<span>LinkedIn Member</span>'), dated(), messageTo('Message'));
  for (const [what, body] of [
    ['one list', outer(row('asha-verma', '') + memberRow)],
    ['a list made of roles', roles(outer(row('asha-verma', '') + memberRow))],
    ['two lists', outer(row('asha-verma', '') + memberRow, connRow('stranger-aa'))],
    ['items in wrappers of their own', wrapped(row('asha-verma', ''), memberRow)],
  ]) {
    test(`a row without a link is not its neighbour’s evidence when the whole list has one container (${what})`, async () => {
      const result = await readConnections(body);
      assert.deepEqual(result.saved, []);
      assertUnproven(result, 'asha-verma', 'ben-okoro');
    });
  }

  for (const [what, page] of [
    ['', (member) => outer(row('asha-verma', '') + member)],
    [' (items in wrappers of their own)', (member) => wrapped(row('asha-verma', ''), member)],
  ]) {
    test(`nor is it on the Sent page${what}`, async () => {
      fx.pages[SENT] = html(page(li(div('<span>LinkedIn Member</span>'), div('<button>Withdraw</button>'))));
      fx.pages[CONNECTIONS] = NO_CONNECTIONS;
      const result = await sync(people('asha-verma', 'ben-okoro'));
      assert.deepEqual(result.saved, []);
      assertUnproven(result, 'asha-verma', 'ben-okoro');
    });
  }

  test('A5: a button that names somebody else is not evidence, and the row is unreadable', async () => {
    const row5 = li('<span>LinkedIn Member</span>', div(link('asha-verma'), dated(), messageTo('Message Zoe Quill')));
    const result = await readConnections(`<ul>${row5}${connRow('stranger-ab')}</ul>`);
    assert.deepEqual(result.saved, []);
    assertUnproven(result, 'asha-verma', 'ben-okoro');

    fx.pages[SENT] = list(li(link('asha-verma'), withdraw('zoe-quill')), sentRow('stranger-ab'));
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    const sent = await sync(people('asha-verma', 'ben-okoro'));
    assert.deepEqual(sent.saved, []);
    assertUnproven(sent, 'asha-verma', 'ben-okoro');
  });

  for (const [what, name, label] of [
    ['a label without a name', 'Asha Verma', 'Message'],
    ['a longer label without a name', 'Asha Verma', 'Send a message to this member'],
    ['a name with a title', 'Asha Verma, PhD', 'Message Asha Verma'],
    ['a first name only', 'Asha Verma', 'Message Asha'],
    ['a name with accents', 'Áshá Vermå', 'Message Asha Verma'],
    ['a name in another script', '李雷', 'Message 李雷'],
    ['a picture with a name', '<img alt="Asha Verma" src="data:,">', 'Message Asha Verma'],
    ['a picture without a name', '<img src="data:,">', 'Message Asha Verma'],
    ['a picture described without a name', '<img alt="" src="data:,">', 'Message Asha Verma'],
  ]) {
    test(`${what} is evidence for the person in the row`, async () => {
      const result = await readConnections(
        `<ul>${li(link('asha-verma', name), dated(2), messageTo(label))}${connRow('stranger-aa')}</ul>`
      );
      assert.deepEqual(result.saved, [['asha-verma', 'accepted', noon(2)]]);
      assert.deepEqual(result.notPendingIds, ids('ben-okoro'), 'every row was readable');
    });
  }

  for (const label of [
    'Withdraw',
    'Withdraw invitation',
    'Withdraw your pending invitation',
    'Withdraw invitation sent to Asha Verma',
  ]) {
    test(`"${label}" is evidence on the Sent page`, async () => {
      fx.pages[SENT] = list(
        li(link('asha-verma'), `<button aria-label="${label}">Withdraw</button>`),
        sentRow('stranger-aa')
      );
      assert.deepEqual((await sync(people('asha-verma'))).saved, [['asha-verma', 'pending']]);
    });
  }

  test('words about time and windows in a button’s label are nobody’s name', async () => {
    const labelled = (slug, label, ...parts) =>
      li(link(slug), ...parts, `<button aria-label="${label}">${label.split(' ')[0]}</button>`);
    fx.pages[SENT] = list(
      labelled('asha-verma', 'Withdraw invitation sent 3 days ago'),
      labelled('ben-okoro', 'Withdraw invitation, opens dialog')
    );
    fx.pages[CONNECTIONS] = list(
      labelled('chitra-rao', 'Message (opens in new window)', dated(2)),
      li(link('dev-menon'), dated(3), '<button aria-label="Send a private message">Message</button>')
    );
    const result = await sync(people('asha-verma', 'ben-okoro', 'chitra-rao', 'dev-menon', 'zoe-quill'));
    assert.deepEqual(result.states, {
      'asha-verma': 'pending',
      'ben-okoro': 'pending',
      'chitra-rao': 'accepted',
      'dev-menon': 'accepted',
    });
    assert.deepEqual(result.notPendingIds, ids('zoe-quill'), 'every row was readable');
  });

  const shared = `<section><h2>Start a conversation</h2><div>${link('asha-verma')}<button>Message</button></div></section>`;
  for (const [what, days] of [
    ['dated', 1],
    ['undated', null],
  ]) {
    test(`A6: a Message card outside the ${what} list is not a connection`, async () => {
      const result = await readConnections(
        `<ul>${connRow('stranger-ab', days)}${connRow('stranger-ac', days)}</ul>${shared}`
      );
      assert.deepEqual(result.saved, []);
      assert.equal(result.connections.status, 'partial');
      assertUnproven(result, 'asha-verma', 'ben-okoro');
    });
  }

  test('a list that shows no dates at all is accepted without dates, once read twice', async () => {
    const readings = [];
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = list(connRow('asha-verma', null), connRow('stranger-aa', null));
    const result = await sync(people('asha-verma', 'ben-okoro'), {
      onEvent: ({ stage, settled }) => stage === 'connections' && readings.push(settled),
    });
    assert.deepEqual(result.saved, [['asha-verma', 'accepted', null]]);
    assert.deepEqual(readings.slice(0, 3), [0, 0, 1], 'opening, first reading, second reading');
    assert.deepEqual(result.connections, { status: 'complete', read: 2 });
    assert.deepEqual(result.notPendingIds, ids('ben-okoro'));
  });

  test('people in a list without dates that only keeps nearby rows are read before it moves on', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    const slugs = ['asha-verma', ...strangers(17)];
    fx.pages[CONNECTIONS] = scrollPage(
      slugs.map((slug) => anonRow(slug, '<div><a href="/messaging/compose/?to=1"><div>Message</div></a></div>'))
    );
    const result = await sync(people('asha-verma', 'ben-okoro'));
    assert.deepEqual(result.saved, [['asha-verma', 'accepted', null]]);
    assert.deepEqual([result.connections, result.notPendingIds], [{ status: 'complete', read: 18 }, ids('ben-okoro')]);
  });

  test('two equally long lists without dates prove nothing: either may be the suggestions', async () => {
    const cards = ['asha-verma', 'stranger-ac'].map((slug) =>
      row(slug, '<button>Message</button><button>Suivre</button>')
    );
    const result = await readConnections(
      `<ul>${connRow('stranger-aa', null)}${connRow('stranger-ab', null)}</ul><ul>${cards.join('')}</ul>`
    );
    assert.deepEqual(result.saved, []);
    assertUnproven(result, 'asha-verma', 'ben-okoro');
  });

  test('in a row without a written name, the picture says whose it is', async () => {
    const photo = `<a href="/in/asha-verma/"><img alt="Photo of Asha Verma"></a>`;
    const readRow = (label) =>
      readConnections(list(`<li>${photo}${dated()}${messageTo(label)}</li>`, connRow('stranger-aa')));
    assert.deepEqual((await readRow('Message Asha Verma')).saved, [['asha-verma', 'accepted', noon(1)]]);
    const result = await readRow('Message Chitra Rao');
    assert.deepEqual(result.saved, []);
    assertUnproven(result, 'asha-verma', 'ben-okoro');
  });

  test('F1: a date that is drawn after the row is not lost', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = list(
      connRow('stranger-aa'),
      row('asha-verma', `<span id="d"></span>${message('asha-verma')}`)
    );
    const result = await sync(people('asha-verma', 'ben-okoro'), {
      onEvent: afterReading(
        1,
        'connections',
        (text) => {
          document.getElementById('d').textContent = text;
        },
        `Connected on ${longDate(2)}`
      ),
    });
    assert.deepEqual(result.saved, [['asha-verma', 'accepted', noon(2)]]);
    assert.deepEqual(result.notPendingIds, ids('ben-okoro'));
  });

  test('a row without a date is unreadable when a later row shows one', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = listPage([
      [connRow('stranger-aa', null), connRow('stranger-ab', null)],
      [connRow('stranger-ac', 3), connRow('stranger-ad', 4)],
    ]);
    const result = await sync(people('ben-okoro'));
    assert.equal(result.connections.status, 'partial');
    assertUnproven(result, 'ben-okoro');
  });

  const inLanguage = (page, lang) => page.replace('<html lang="en">', `<html lang="${lang}">`);
  const withoutLanguage = (page) => page.replace('<html lang="en">', '<html>');
  const french = `<ul>${row('stranger-ab', '<button>Message</button>')}</ul><section>${row('asha-verma', '<button>Message</button><button>Suivre</button>')}</section>`;
  for (const [what, page] of [
    ['without a language', withoutLanguage(html(french))],
    ['marked as French', inLanguage(html(french), 'fr')],
    ['wrongly marked as English', html(french)],
  ]) {
    test(`N2: a suggestion card in another language is not a connection (page ${what})`, async () => {
      const result = await readConnections(page);
      assert.deepEqual(result.saved, []);
      assertUnproven(result, 'asha-verma', 'ben-okoro');
    });
  }

  test('N1: pages in French prove nothing', async () => {
    fx.pages[SENT] = withoutLanguage(
      html(
        `<h1>Personnes (2)</h1><ul>${row('asha-verma', '<button>Retirer</button>')}${row('stranger-aa', '<button>Retirer</button>')}</ul>`
      )
    );
    fx.pages[CONNECTIONS] = withoutLanguage(
      html(
        `<ul>${row('stranger-ab', '<p>En relation depuis le 2 décembre 2026</p><button aria-label="Envoyer un message à Stranger Ab">Message</button>')}</ul>`
      )
    );
    const result = await sync(people('asha-verma', 'ben-okoro'));
    assert.deepEqual(result.saved, []);
    assertUnproven(result, 'asha-verma', 'ben-okoro');
  });

  const cardOf = (slug) => row(slug, `${message(slug)}<button>Suivre</button>`);
  for (const [what, cards] of [
    ['one card', ['asha-verma']],
    ['two cards', ['asha-verma', 'stranger-ac']],
  ]) {
    test(`rule 7: beside a single undated connection, ${what} on a page without a language marks nobody`, async () => {
      const page = html(`<ul>${row('stranger-ab', message('stranger-ab'))}</ul><ul>${cards.map(cardOf).join('')}</ul>`);
      const result = await readConnections(withoutLanguage(page));
      assert.deepEqual(result.saved, []);
      assertUnproven(result, 'asha-verma', 'ben-okoro');
    });
  }

  const undated = list(...['asha-verma', 'stranger-aa', 'stranger-ab'].map((slug) => row(slug, message(slug))));
  for (const [what, page] of [
    ['no language', withoutLanguage(undated)],
    ['an empty language', inLanguage(undated, '')],
  ]) {
    test(`rule 7: rows without a date on a page with ${what} mark nobody`, async () => {
      const result = await readConnections(page);
      assert.deepEqual(result.saved, []);
      assert.equal(result.connections.status, 'unreadable');
      assertUnproven(result, 'asha-verma', 'ben-okoro');
    });
  }

  test('rule 7: rows without a date on a page that says it is in English are connections', async () => {
    const result = await readConnections(undated);
    assert.deepEqual(result.saved, [['asha-verma', 'accepted', null]]);
    assert.deepEqual(result.notPendingIds, ids('ben-okoro'));
  });

  test('rule 18: Sent invitations and dated connections are read without a language', async () => {
    fx.pages[SENT] = withoutLanguage(list(sentRow('asha-verma'), sentRow('stranger-aa')));
    fx.pages[CONNECTIONS] = withoutLanguage(list(connRow('ben-okoro'), connRow('stranger-ab')));
    const result = await sync(people('asha-verma', 'ben-okoro', 'chitra-rao'));
    assert.deepEqual(result.states, { 'asha-verma': 'pending', 'ben-okoro': 'accepted' });
    assert.deepEqual(result.notPendingIds, ids('chitra-rao'));
  });

  for (const [lang, status, saved] of [
    ['fr', 'unreadable', []],
    ['de-DE', 'unreadable', []],
    ['en', 'complete', ['asha-verma']],
    ['EN-us', 'complete', ['asha-verma']],
    ['', 'complete', ['asha-verma']],
  ]) {
    test(`rule 18: a page with lang="${lang}" is ${status}`, async () => {
      const result = await readConnections(inLanguage(list(connRow('asha-verma'), connRow('stranger-aa')), lang));
      assert.deepEqual(Object.keys(result.states), saved);
      assert.equal(result.connections.status, status);
    });
  }
});

describe('rules 6 and 11: people whose link changed', () => {
  const sentAs = (slug, name) => `<li>${link(slug, name)}<button>Withdraw</button></li>`;

  for (const [what, name] of [
    ['the same name', 'Asha Verma'],
    ['a title added', 'Asha Verma, PhD'],
    ['other accents', 'ASHA VERMÁ'],
  ]) {
    test(`R1: a row with ${what} but another link withholds "no longer pending" for that person only`, async () => {
      fx.pages[SENT] = list(sentAs('asha-verma-phd', name), sentRow('stranger-aa'));
      fx.pages[CONNECTIONS] = NO_CONNECTIONS;
      const result = await sync(people('asha-verma', 'ben-okoro'));
      assert.deepEqual(result.saved, [], 'a name never proves anything');
      assert.deepEqual([result.notPendingIds, result.uncheckedIds], [ids('ben-okoro'), ids('asha-verma')]);
    });
  }

  for (const [stored, shown] of [
    ['Asha More', 'Asha More, PhD'],
    ['Asha Day', 'Asha Day MBA'],
    ['Asha An', 'Asha An Lee'],
    ['Asha New', 'Dr. Asha New'],
  ]) {
    test(`a surname that is also a word on buttons counts: "${stored}" is "${shown}"`, async () => {
      fx.pages[SENT] = list(sentAs('new-link-77', shown), sentRow('stranger-aa'));
      fx.pages[CONNECTIONS] = NO_CONNECTIONS;
      const result = await sync([person('old-link-11', { name: stored }), person('ben-okoro')]);
      assert.deepEqual([result.notPendingIds, result.uncheckedIds], [ids('ben-okoro'), ids('old-link-11')]);
    });
  }

  test('a namesake among the connections withholds it too', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = list(
      connRow('stranger-aa'),
      `<li>${link('verma-9b1', 'Asha Verma')}${connected(2)}${message('asha-verma')}</li>`
    );
    const result = await sync(people('asha-verma', 'ben-okoro'));
    assert.deepEqual([result.notPendingIds, result.uncheckedIds], [ids('ben-okoro'), ids('asha-verma')]);
  });

  for (const [what, name, stored] of [
    ['one shared first name', 'Asha Rao', 'Asha Verma'],
    ['a one-word name', 'Asha', 'Asha Verma'],
    ['a person stored without a name', 'Asha Verma', ''],
  ]) {
    test(`${what} withholds nothing`, async () => {
      fx.pages[SENT] = list(sentAs('someone-else', name), sentRow('stranger-aa'));
      fx.pages[CONNECTIONS] = NO_CONNECTIONS;
      const result = await sync([person('asha-verma', { name: stored })]);
      assert.deepEqual(result.notPendingIds, ids('asha-verma'));
    });
  }

  test('U1: accents match however the link writes them', async () => {
    const [composed, decomposed] = ['NFC', 'NFD'].map((form) => 'jos\u00e9-diaz'.normalize(form));
    for (const [stored, shown] of [
      [composed, decomposed],
      [decomposed, composed],
    ]) {
      fx.pages[SENT] = list(sentRow('jose', `/in/${encodeURIComponent(shown)}/`), sentRow('stranger-aa'));
      const result = await sync([person('jose', { slug: stored })]);
      assert.deepEqual(result.saved, [['jose', 'pending']]);
    }
  });
});

describe('rule 7: evidence must be in the person’s own row', () => {
  test('suggestion cards inside the list page are never read as connections', async () => {
    const icon = (label) => `<button aria-label="${label}"><svg></svg></button>`;
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = listPage([[connRow('stranger-aa'), connRow('stranger-ab')]], {
      bottom: `<section><h2>People you may know</h2>
        ${suggestion('asha-verma')}
        ${suggestion('ben-okoro', icon('Follow Ben Okoro'))}
        ${suggestion('chitra-rao', `${message('chitra-rao')}${icon('Invite Chitra Rao to connect')}`)}
        ${suggestion('dev-patel', '<a href="/preload/custom-invite/?vanityName=dev-patel">Connect</a>')}
        ${suggestion('esi-mensah', '<button>Pending</button>')}
      </section>`,
    });
    const result = await sync(people('asha-verma', 'ben-okoro', 'chitra-rao', 'dev-patel', 'esi-mensah'));
    assert.deepEqual(result.saved, []);
    assert.equal(result.connections.read, 2);
    // Offering both Message and Connect is contradictory, so that row proves nothing either way.
    assertUnproven(result, 'asha-verma', 'ben-okoro', 'chitra-rao', 'dev-patel', 'esi-mensah');
  });

  test('plain suggestion cards and their own "Show more" are ignored and do not spoil a finished list', async () => {
    const cards = `<section>${suggestion('ben-okoro')}${suggestion('chitra-rao')}<button>Show more</button></section>`;
    fx.pages[SENT] = listPage([[sentRow('stranger-aa')]], { bottom: cards });
    fx.pages[CONNECTIONS] = listPage([[connRow('stranger-ab')]], { bottom: suggestion('asha-verma') });
    const result = await sync(people('asha-verma'));
    assert.deepEqual(result.saved, []);
    assert.deepEqual(
      [result.invitations, result.connections],
      [
        { status: 'complete', read: 1 },
        { status: 'complete', read: 1 },
      ]
    );
    assert.deepEqual(result.notPendingIds, ids('asha-verma'));
    assert.deepEqual(clicks(), []);
  });

  test('a neighbour’s button or date is not borrowed', async () => {
    fx.pages[SENT] = listPage([[row('asha-verma', ''), sentRow('stranger-aa')]]);
    fx.pages[CONNECTIONS] = listPage([[row('asha-verma', ''), connRow('stranger-ab')]]);
    const result = await sync(people('asha-verma'));
    assert.deepEqual(result.saved, []);
    assertUnproven(result, 'asha-verma');
  });

  test('a Message button on the Sent page or a Withdraw button on the Connections page proves nothing', async () => {
    fx.pages[SENT] = listPage([[row('asha-verma', message('asha-verma')), sentRow('stranger-aa')]]);
    fx.pages[CONNECTIONS] = listPage([[row('ben-okoro', withdraw('ben-okoro')), connRow('stranger-ab')]]);
    const result = await sync(people('asha-verma', 'ben-okoro'));
    assert.deepEqual(result.saved, []);
    assertUnproven(result, 'asha-verma', 'ben-okoro');
  });
});

describe('rule 7: only what the page shows, and only its main list', () => {
  const card = row('asha-verma', message('asha-verma'));
  const two = `${connRow('stranger-aa')}${connRow('stranger-ab')}`;

  test('a hidden control is no evidence', async () => {
    fx.pages[SENT] = list(
      sentRow('stranger-aa'),
      row('asha-verma', `<div style="display:none">${withdraw('asha-verma')}</div>`)
    );
    const result = await sync(people('asha-verma'));
    assert.deepEqual(result.saved, []);
    assertUnproven(result, 'asha-verma');
  });

  for (const [what, style, states] of [
    ['is shown', '', { 'asha-verma': 'pending' }],
    ['is hidden', 'display:none', {}],
    ['cannot be seen', 'visibility:hidden', {}],
  ]) {
    test(`a link and a button without a box of their own count as their row does (it ${what})`, async () => {
      fx.pages[SENT] = html(`<style>.bare a, .bare button { display: contents }</style>
        <ul>${sentRow('stranger-aa')}</ul><ul class="bare" style="${style}">${sentRow('asha-verma')}</ul>`);
      fx.pages[CONNECTIONS] = NO_CONNECTIONS;
      assert.deepEqual((await sync(people('asha-verma'))).states, states);
    });
  }

  test('a hidden row does not exist', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = html(
      `<ul>${two}</ul><ul style="display:none">${row('ghost-row', '<p>Hello</p>')}${connRow('asha-verma')}</ul>`
    );
    const result = await sync(people('asha-verma'));
    assert.deepEqual(result.saved, []);
    assert.deepEqual([result.connections, result.notPendingIds], [{ status: 'complete', read: 2 }, ids('asha-verma')]);
  });

  for (const tag of ['aside', 'nav', 'footer']) {
    test(`people in <${tag}> inside the page are not in the list`, async () => {
      fx.pages[SENT] = NO_INVITATIONS;
      fx.pages[CONNECTIONS] = html(`<ul>${two}</ul><${tag}><ul>${connRow('asha-verma')}${card}</ul></${tag}>`);
      const result = await sync(people('asha-verma'));
      assert.deepEqual(result.saved, []);
      assert.deepEqual(result.connections, { status: 'complete', read: 2 });
    });
  }

  test('"No sent invitations" inside somebody’s row does not mean the list is empty', async () => {
    fx.pages[SENT] = list(row('ghost-row', '<p>No sent invitations</p>'));
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    const result = await sync(people('asha-verma'));
    assert.equal(result.invitations.status, 'unreadable');
    assertUnproven(result, 'asha-verma');
  });
});

describe('rule 8: unreadable rows', () => {
  const ID_LINK = '/in/ACoAABcd1234567890abcdefghijklmnopqrstu/';

  test('ID-style links on the Sent page leave only Connections to go by', async () => {
    fx.pages[SENT] = listPage([
      [sentRow('stranger-aa', ID_LINK), sentRow('stranger-ab', ID_LINK.replace('Bcd', 'Xyz'))],
    ]);
    fx.pages[CONNECTIONS] = listPage([[connRow('asha-verma', 2), connRow('stranger-ac', 3)]]);
    const result = await sync(people('asha-verma', 'ben-okoro'));
    assert.deepEqual(result.states, { 'asha-verma': 'accepted' });
    assert.deepEqual(result.invitations, { status: 'partial', read: 2 });
    assert.equal(result.connections.status, 'complete');
    assertUnproven(result, 'ben-okoro');
  });

  for (const [what, bad] of [
    ['an ID-style link', connRow('stranger-ab', 2, ID_LINK)],
    ['a link that is not a profile address', connRow('stranger-ab', 2, '/in/')],
    ['no evidence', row('stranger-ab', '')],
    ['no link at all', `<li><span>LinkedIn Member</span>${message('stranger-ab')}</li>`],
  ]) {
    test(`one connection row with ${what} blocks "no longer pending"`, async () => {
      fx.pages[SENT] = NO_INVITATIONS;
      fx.pages[CONNECTIONS] = listPage([
        [connRow('asha-verma', 1), bad, connRow('stranger-ac', 3), connRow('stranger-ad', 4)],
      ]);
      const result = await sync(people('asha-verma', 'ben-okoro'));
      assert.deepEqual(result.states, { 'asha-verma': 'accepted' });
      assertUnproven(result, 'ben-okoro');
    });
  }

  test('a suggestion card whose link cannot be read does not hide an unreadable row', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = listPage(
      [
        [
          connRow('stranger-aa'),
          `<li><span>LinkedIn Member</span>${message('stranger-ab')}</li>`,
          connRow('stranger-ac'),
        ],
      ],
      { bottom: `<div class="w3"><a href="/in/">Someone</a><button>Connect</button></div>` }
    );
    assertUnproven(await sync(people('ben-okoro')), 'ben-okoro');
  });

  test('an unreadable row still counts when a suggestion card has taken its place', async () => {
    const unreadable = (button) => `<li><a href="/in/">LinkedIn Member</a><button>${button}</button></li>`;
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = list(connRow('stranger-aa'), unreadable('Message'), connRow('stranger-ac'));
    const replace = (card) => {
      document.querySelectorAll('li')[1].outerHTML = card;
    };
    const result = await sync(people('ben-okoro'), {
      onEvent: afterReading(1, 'connections', replace, unreadable('Connect')),
    });
    assert.deepEqual(result.connections, { status: 'partial', read: 2 });
    assertUnproven(result, 'ben-okoro');
  });

  test('a suggestion card drawn before its button is not an unreadable row once the button is there', async () => {
    fx.pages[SENT] = NO_INVITATIONS;
    fx.pages[CONNECTIONS] = list(connRow('stranger-aa'), `<li>${link('stranger-ab')}</li>`, connRow('stranger-ac'));
    const draw = () => document.querySelectorAll('li')[1].insertAdjacentHTML('beforeend', '<button>Connect</button>');
    const result = await sync(people('ben-okoro'), { onEvent: afterReading(1, 'connections', draw) });
    assert.deepEqual(result.connections, { status: 'complete', read: 2 });
    assert.deepEqual(result.notPendingIds, ids('ben-okoro'));
  });

  for (const [what, slug] of [
    ['an ID-style link', ID_LINK.split('/')[2].toLowerCase()],
    ['a link that cannot be read', ''],
  ]) {
    test(`rule 11: a person stored under ${what} is never matched and never "no longer pending"`, async () => {
      fx.pages[SENT] = listPage([[sentRow('stranger-aa')]]);
      fx.pages[CONNECTIONS] = listPage([[connRow('stranger-ab')]]);
      const result = await sync(people(slug, 'ben-okoro'));
      assert.deepEqual(result.notPendingIds, ids('ben-okoro'));
      assert.deepEqual(result.uncheckedIds, ids(slug));
    });
  }
});
