/**
 * Invented LinkedIn list pages for the connections sync tests (REQ-F21), read in real Chromium.
 * The people are invented and the class names meaningless: only structure and labels may be relied on.
 * Rule numbers in the test names are the numbered rules of REQ-F21.
 * Importing this file starts one browser for the test file and closes it at the end.
 */
import { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { launchFixtureBrowser } from './browser.js';
import { runConnectionSync } from '../automation/sync/sync.js';

export const SENT = '/mynetwork/invitation-manager/sent/';
export const CONNECTIONS = '/mynetwork/invite-connect/connections/';
export const LIST_PATHS = { invitations: SENT, connections: CONNECTIONS };
export const WAIT_SCALE = 0.004;
const DAY_MS = 24 * 60 * 60 * 1000;

export let fx;
before(async () => {
  fx = await launchFixtureBrowser();
});
after(() => fx.close());
beforeEach(() => {
  for (const key of Object.keys(fx.pages)) delete fx.pages[key];
  fx.requests.length = 0;
});

export const daysAgo = (days) => new Date(Date.now() - days * DAY_MS);
export const longDate = (days) =>
  daysAgo(days).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
/** 12:00 on that day, which is what the app stores; never later than now. */
export const noon = (days) => {
  const d = daysAgo(days);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
};
const nameOf = (slug) => slug.replace(/(^|-)(.)/g, (_, dash, letter) => (dash && ' ') + letter.toUpperCase());

/** Every click on the page is recorded, whoever makes it and whatever it lands on. */
const RECORDER = `
  document.addEventListener('click', (e) => {
    const el = e.target.closest('button, a, [role="button"]') || e.target;
    const label = (el.getAttribute('aria-label') || el.textContent).trim();
    fetch('/__hit?' + encodeURIComponent(label), { keepalive: true });
  }, true);`;
export const html = (body, script = '') =>
  `<!doctype html><html lang="en"><title>LinkedIn</title><nav><a href="/in/me-myself/">Me</a></nav><main>${body}</main><script>${RECORDER}${script}</script>`;
export const clicks = () =>
  fx.requests.filter((r) => r.includes('/__hit?')).map((r) => decodeURIComponent(r.split('/__hit?')[1]));
export const visits = () => fx.requests.map((r) => new URL(r).pathname).filter((p) => p !== '/__hit');

/* ---- Layout 1: a semantic list with a "Load more" button ---- */

const links = (slug, href = `/in/${slug}/`) => `
  <a class="q7x" href="${href}?miniProfileUrn=1"><img alt="${nameOf(slug)}"></a>
  <div class="b2k"><a class="q7y" href="https://www.linkedin.com${href}"><span>${nameOf(slug)}</span></a><p>Engineer</p></div>`;
export const row = (slug, controls, href) =>
  `<li class="zk1"><div class="m0">${links(slug, href)}</div><div class="m1">${controls}</div></li>`;
export const withdraw = (slug) =>
  `<button class="t9" aria-label="Withdraw invitation sent to ${nameOf(slug)}"><span>Withdraw</span></button>`;
export const sentRow = (slug, href) => row(slug, `<span>Sent 3 days ago</span>${withdraw(slug)}`, href);
export const message = (slug) =>
  `<button class="t9" aria-label="Message ${nameOf(slug)}"><span>Message</span></button>`;
export const connected = (days) => `<p class="d4">Connected on ${typeof days === 'number' ? longDate(days) : days}</p>`;
export const connRow = (slug, days = 1, href) =>
  row(
    slug,
    `${days === null ? '' : connected(days)}${message(slug)}<button aria-label="Show more actions"><svg></svg></button>`,
    href
  );
export const suggestion = (
  slug,
  control = `<button aria-label="Invite ${nameOf(slug)} to connect"><span>Connect</span></button>`
) => `<div class="w3"><div>${links(slug)}</div><div>${control}</div></div>`;

export const listPage = (
  batches,
  { top = '', bottom = '', more = '<button id="more" class="t9">Load more</button>' } = {}
) =>
  html(
    `<div class="r5"><header>${top}</header><ul id="list" class="r6">${(batches[0] || []).join('')}</ul>${
      batches.length > 1 ? more : ''
    }${bottom}</div>`,
    `
    const rest = ${JSON.stringify(batches.slice(1).map((b) => b.join('')))};
    document.getElementById('more')?.addEventListener('click', (e) => {
      document.getElementById('list').insertAdjacentHTML('beforeend', rest.shift());
      if (!rest.length) e.currentTarget.remove();
    });`
  );

/* ---- Layout 2: anonymous nested divs in an inner scroller that only keeps nearby rows ---- */

export const anonRow = (slug, evidence) => `
  <div class="_8f" style="display:contents"><div><div><a href="/in/${encodeURIComponent(slug).toUpperCase()}?trk=x"><div></div></a></div>
  <div><div><a href="/in/${slug}/"><div>${nameOf(slug)}</div></a></div><div>Engineer</div>${evidence}</div></div></div>`;
export const anonSent = (slug) => anonRow(slug, `<div><div role="button" tabindex="0"><div>Withdraw</div></div></div>`);
export const anonConn = (slug, days) =>
  anonRow(
    slug,
    `<div><span>Connected on</span><span>${longDate(days)}</span></div><div><a href="/messaging/compose/?to=1"><div>Message</div></a></div>`
  );

/** 60px rows in a 240px window: rows outside it are taken out of the DOM, and more arrive at the bottom. */
export const scrollPage = (rows, { top = '', batch = 6 } = {}) =>
  html(
    `<div>${top}<div id="s" style="height:240px;overflow-y:auto"><div id="h" style="position:relative"></div></div></div>`,
    `
    const rows = ${JSON.stringify(rows)};
    const s = document.getElementById('s'), h = document.getElementById('h');
    let loaded = ${batch};
    const draw = () => {
      const n = Math.min(loaded, rows.length);
      h.style.height = n * 60 + 'px';
      const from = Math.max(0, Math.floor(s.scrollTop / 60) - 1), to = Math.min(n, from + 7);
      h.innerHTML = rows.slice(from, to).map((r, i) =>
        '<div style="position:absolute;height:60px;overflow:hidden;top:' + (from + i) * 60 + 'px">' + r + '</div>').join('');
    };
    s.addEventListener('scroll', () => {
      if (s.scrollTop + 240 >= h.offsetHeight - 5 && loaded < rows.length) loaded += ${batch};
      draw();
    });
    draw();`
  );

export const NO_INVITATIONS = html('<div class="r5"><h2>No sent invitations</h2><p>Grow your network.</p></div>');
export const NO_CONNECTIONS = html('<div class="r5"><h2>You don’t have any connections yet</h2></div>');
export const CHANGED = html('<div class="r5"><h1>Something new</h1><p>We moved things around.</p></div>');

export const strangers = (count, prefix = 'stranger') =>
  Array.from(
    { length: count },
    (_, i) => `${prefix}-${String.fromCharCode(97 + Math.floor(i / 26))}${String.fromCharCode(97 + (i % 26))}`
  );
export const person = (slug, extra = {}) => ({
  id: `id-${slug}`,
  slug,
  name: nameOf(slug),
  sentAt: daysAgo(5),
  settled: false,
  ...extra,
});
export const people = (...slugs) => slugs.map((slug) => person(slug));
export const ids = (...slugs) => slugs.map((slug) => `id-${slug}`);

export async function sync(candidates, options = {}) {
  const saved = [];
  const events = [];
  const pauses = [];
  const result = await runConnectionSync(
    options.page || fx.page,
    { candidates },
    {
      signal: options.signal,
      emit: (type, payload) => {
        events.push({ type, ...payload });
        options.onEvent?.(payload);
      },
      requestManualAttention: async (issue) => {
        pauses.push(issue.reason);
        await options.onPause?.(issue);
      },
      onPending: async ({ id }) => {
        saved.push([id.slice(3), 'pending']);
        return options.onSave?.(id);
      },
      onAccepted: async ({ id }, acceptedAt) => {
        saved.push([id.slice(3), 'accepted', acceptedAt]);
        return options.onSave?.(id);
      },
      waitScale: WAIT_SCALE,
      maxSteps: options.maxSteps,
    }
  );
  // A click is reported by a request of its own. Once a later one is answered, the last click has arrived too.
  if (!options.page) await fx.page.evaluate(() => fetch('/__hit')).catch(() => {});
  return { ...result, saved, states: Object.fromEntries(saved.map(([slug, state]) => [slug, state])), events, pauses };
}

/** Asserts that a run proved nobody "no longer pending" and left `slugs` as they were. */
export function assertUnproven(result, ...slugs) {
  assert.deepEqual(result.notPendingIds, []);
  assert.deepEqual(result.uncheckedIds, ids(...slugs));
}

/** An `onEvent` that acts right after the nth reading of a page, or with 0 when it starts to open. */
export const atReading = (n, stage, act) => {
  let readings = -1;
  return (event) => {
    if (event.stage === stage && ++readings === n) act();
  };
};
export const afterReading = (n, stage, change, arg) => atReading(n, stage, () => void fx.page.evaluate(change, arg));
export const link = (slug, text = nameOf(slug)) => `<a href="/in/${slug}/">${text}</a>`;
export const list = (...rows) => html(`<ul>${rows.join('')}</ul>`);
