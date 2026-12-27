import { register } from 'node:module';
import assert from 'node:assert/strict';
import { after, afterEach } from 'node:test';
import { window } from './dom.js'; // Must stay above React and Testing Library, which look for a page when they load.
import { act, cleanup, render } from '@testing-library/react';
import { createElement } from 'react';

register('./jsxLoader.js', import.meta.url);
const { default: App } = await import('../src/App.jsx');

const DEFAULT_ROUTES = {
  'GET /api/health': { db: 'connected', browserReady: true, activeJob: null },
  'GET /api/settings': { defaultMaxFetch: 50, minDelaySec: 20, maxDelaySec: 40, dailySoftLimit: 60 },
  'GET /api/automation/daily-count': { sentLast24h: 0, dailySoftLimit: 60 },
  'GET /api/runs': { items: [] },
  'GET /api/profiles': { items: [], total: 0, counts: { all: 0 } },
};

let server = null;

class FakeEventSource {
  readyState = 1;
  listeners = {};
  constructor(url) {
    server.streams.push(Object.assign(this, { url }));
    // An unknown run gets an HTTP error, after which a browser does not reconnect by itself.
    if (server.unknownRuns.some((jobId) => url.endsWith(`/${jobId}`))) {
      this.readyState = 2;
      setTimeout(() => this.onerror?.());
    }
  }
  addEventListener(name, listener) {
    this.listeners[name] = listener;
  }
  close() {
    this.readyState = 2;
  }
}

export const NO_ANSWER = Symbol('no answer');

/**
 * Opens the real app on `path` against a fake server.
 * `routes` maps "METHOD /path" to an answer, or to a function of the query
 * and the sent body that returns one (or a promise of one). A function that
 * throws answers with that error; one that throws NO_ANSWER does not answer.
 */
export async function openApp(path, { routes = {}, session = {}, unknownRuns = [] } = {}) {
  server = { requests: [], streams: [], unknownRuns, routes: { ...DEFAULT_ROUTES, ...routes } };
  globalThis.EventSource = FakeEventSource;
  globalThis.fetch = async (url, { method = 'GET', body } = {}) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    server.requests.push(`${method} ${url}`);
    const route = server.routes[`${method} ${pathname}`];
    if (route === undefined)
      return Response.json({ error: `No fake answer for ${method} ${pathname}` }, { status: 404 });
    try {
      return Response.json(await (typeof route === 'function' ? route(searchParams, body && JSON.parse(body)) : route));
    } catch (err) {
      if (err === NO_ANSWER) throw new TypeError('Failed to fetch', { cause: err });
      return Response.json({ error: err.message }, { status: 500 });
    }
  };
  for (const [key, value] of Object.entries(session)) sessionStorage.setItem(key, JSON.stringify(value));
  window.history.replaceState(null, '', path);
  await act(async () => {
    render(createElement(App));
  });

  return {
    requests: server.requests,
    routes: server.routes,
    /** Sends one event of the run the page is following. */
    emit: (name, payload) => act(async () => server.streams.at(-1).listeners[name]({ data: JSON.stringify(payload) })),
    goTo: (nextPath) =>
      act(async () => {
        window.history.pushState(null, '', nextPath);
        window.dispatchEvent(new window.PopStateEvent('popstate'));
      }),
  };
}

/** Compares elements without assert.equal, which prints both when they differ: for a DOM node, the whole page. */
export function assertFocus(element, where) {
  const active = document.activeElement;
  assert.ok(
    active === element,
    `focus should be on ${where}, but is on <${active.tagName}> ${active.textContent.slice(0, 60)}`
  );
}

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
});
after(() => window.close());
