/** Starts the real app for route tests: real HTTP and a real local database, with only the Playwright calls faked. */
import './testEnv.js';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../app.js';
import { JobManager } from '../services/jobManager.js';

export async function listen(app) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

export async function close(server) {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}

/** A browser that is installed but must not be opened. */
export const noBrowser = {
  getBrowserStatus: () => ({ ready: true, executablePath: '/fake/chromium' }),
  getBrowserPage: async () => {
    throw new Error('These tests must never open a browser');
  },
};

async function* readEvents(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop();
    for (const part of parts) {
      const match = part.match(/^event: (\w+)\ndata: (.*)$/);
      if (match) yield { event: match[1], data: JSON.parse(match[2]) };
    }
  }
}

/** Serves the app on a random port. `api` sends JSON and reads the answer; `events` reads the stream of a job. */
export async function startServer({ jobs = new JobManager(), automation, clientDist } = {}) {
  const server = await listen(createApp({ jobs, automation, clientDist }));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  return {
    base,
    port,
    jobs,
    server,

    async api(method, pathname, body, { headers = {} } = {}) {
      const res = await fetch(`${base}${pathname}`, {
        method,
        headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      const isJson = res.headers.get('content-type')?.includes('application/json');
      return { status: res.status, headers: res.headers, text, json: isJson ? JSON.parse(text) : null };
    },

    /** Reads a job's events until `until` arrives, then disconnects. */
    async events(jobId, until = 'job_done') {
      const controller = new AbortController();
      const res = await fetch(`${base}/api/automation/stream/${jobId}`, { signal: controller.signal });
      const events = [];
      for await (const event of readEvents(res.body)) {
        events.push(event);
        if (event.event === until) break;
      }
      controller.abort();
      return events;
    },

    async stop() {
      await jobs.abortActiveJob();
      await close(server);
    },
  };
}

/** The app with scripted stand-ins for the browser and the Playwright loops. `calls` counts what the routes used. */
export async function startAppWith({
  batch,
  search,
  sync,
  openBrowser = async () => ({ page: {} }),
  closeBrowser = async () => {},
  isBrowserReady = true,
} = {}) {
  const calls = { batches: [], reads: 0, opened: 0, closed: 0 };
  const server = await startServer({
    automation: {
      getBrowserStatus: () => ({ ready: isBrowserReady, executablePath: '/fake/chromium' }),
      getBrowserPage: async () => {
        calls.opened++;
        return openBrowser();
      },
      closeBrowser: async () => {
        calls.closed++;
        await closeBrowser();
      },
      runSearchFetch: async (_page, params, ctx) => search(params, ctx),
      runConnectBatch: async (_page, args, ctx) => {
        calls.batches.push(args);
        return batch(args, ctx);
      },
      runConnectionSync: (page, params, ctx) => {
        calls.reads++;
        return sync(page, params, ctx);
      },
    },
  });
  return { ...server, calls };
}

/** Starts a job and returns its id. */
export async function startJob(app, path, body) {
  const { status, json } = await app.api('POST', `/api/automation/${path}`, body);
  assert.equal(status, 202, JSON.stringify(json));
  return json;
}

/** Holds a scripted run open until `release()`, or until the job is stopped so a failed test cannot hang. */
export function gate() {
  let release;
  const released = new Promise((resolve) => {
    release = resolve;
  });
  const wait = (signal) =>
    Promise.race([released, new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))]);
  return { release, wait };
}
