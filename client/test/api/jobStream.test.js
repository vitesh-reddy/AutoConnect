import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { subscribeToJob } from '../../src/api/jobStream.js';

const realEventSource = globalThis.EventSource;
let sources = [];

class FakeEventSource {
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.listeners = {};
    sources.push(this);
  }
  addEventListener(name, fn) {
    this.listeners[name] = fn;
  }
  close() {
    this.readyState = 2;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  drop({ forGood = false } = {}) {
    this.readyState = forGood ? 2 : 0;
    this.onerror?.();
  }
  emit(name, payload) {
    this.listeners[name]?.({ data: typeof payload === 'string' ? payload : JSON.stringify(payload) });
  }
}

beforeEach(() => {
  sources = [];
  globalThis.EventSource = FakeEventSource;
});
afterEach(() => {
  globalThis.EventSource = realEventSource;
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 15));

function follow(getHealth) {
  const seen = { reconnecting: [], done: [], lost: 0, progress: [] };
  const stop = subscribeToJob(
    'job_1',
    {
      onReconnectChange: (value) => seen.reconnecting.push(value),
      send_progress: (p) => seen.progress.push(p),
      job_done: (p) => seen.done.push(p),
      onLost: () => {
        seen.lost += 1;
      },
    },
    { getHealth, retryMs: 1 }
  );
  return { seen, stop };
}

test('a run the restarted server does not know is reported lost, once', async () => {
  const { seen } = follow(async () => ({ activeJob: null }));
  sources[0].open();
  sources[0].drop({ forGood: true });
  await settle();
  sources[1].drop({ forGood: true }); // The server answers 404 for the job.
  await settle();
  assert.equal(seen.lost, 1);
  assert.equal(sources.length, 2);
  assert.deepEqual(seen.reconnecting, [false, true, true]);
});

test('a run that finished while disconnected still delivers its result', async () => {
  const { seen } = follow(async () => ({ activeJob: null }));
  sources[0].drop({ forGood: true });
  await settle();
  sources[1].open();
  sources[1].emit('job_done', { type: 'send', status: 'completed' });
  await settle();
  assert.deepEqual(seen.done, [{ type: 'send', status: 'completed' }]);
  assert.equal(seen.lost, 0);
});

test('a closed stream is reopened while the server still runs the job', async () => {
  const { seen, stop } = follow(async () => ({ activeJob: { jobId: 'job_1' } }));
  sources[0].drop({ forGood: true });
  await settle();
  assert.equal(sources.length, 2);
  sources[1].open();
  assert.equal(seen.reconnecting.at(-1), false);
  assert.equal(seen.lost, 0);
  stop();
});

test('nothing is given up while the server is unreachable', async () => {
  let up = false;
  const { seen, stop } = follow(async () => {
    if (!up) throw new Error('offline');
    return { activeJob: { jobId: 'job_1' } };
  });
  sources[0].drop({ forGood: true });
  await settle();
  assert.equal(seen.lost, 0);
  assert.equal(sources.length, 1);
  up = true;
  await settle();
  assert.equal(sources.length, 2);
  stop();
});

test('malformed events are skipped and nothing arrives after the run is done', () => {
  const { seen } = follow(async () => ({ activeJob: null }));
  sources[0].open();
  sources[0].emit('send_progress', '{oops');
  sources[0].emit('job_done', { status: 'completed' });
  sources[0].emit('job_done', { status: 'completed' });
  sources[0].emit('send_progress', { index: 1 });
  assert.equal(seen.done.length, 1);
  assert.deepEqual(seen.progress, []);
  assert.equal(sources[0].readyState, 2);
});
