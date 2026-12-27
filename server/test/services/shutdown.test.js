/** Shutdown order and time limits, with a stand-in for `process` so nothing here can end the test run. */
import '../../test-helpers/testEnv.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'events';
import { handleShutdown } from '../../services/shutdown.js';

function start(overrides = {}) {
  const steps = [];
  const proc = new EventEmitter();
  const exited = new Promise((resolve) => {
    proc.exit = (code) => {
      steps.push(`exit ${code}`);
      resolve(code);
    };
  });
  const step = (name) => async () => {
    steps.push(name);
  };
  handleShutdown({
    proc,
    abortJob: step('abort job'),
    closeBrowser: step('close browser'),
    disconnectDb: step('disconnect db'),
    closeServer: step('close server'),
    stepTimeoutMs: 20,
    ...overrides,
  });
  return { proc, steps, exited };
}

test.beforeEach((t) => {
  for (const method of ['log', 'error']) t.mock.method(console, method, () => {});
});

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  test(`${signal} stops the run, then closes the browser, database and server, and exits 0`, async () => {
    const { proc, steps, exited } = start();
    proc.emit(signal);
    proc.emit(signal);
    assert.equal(await exited, 0);
    assert.deepEqual(steps, ['abort job', 'close browser', 'disconnect db', 'close server', 'exit 0']);
  });
}

test('an uncaught exception still closes the browser, then exits 1', async () => {
  const { proc, steps, exited } = start();
  proc.emit('uncaughtException', new Error('boom'));
  assert.equal(await exited, 1);
  assert.deepEqual(steps, ['abort job', 'close browser', 'disconnect db', 'close server', 'exit 1']);
});

test('a step that hangs or fails does not stop the ones after it', async () => {
  const { proc, steps, exited } = start({
    abortJob: () => new Promise(() => {}),
    closeBrowser: async () => {
      throw new Error('browser is gone');
    },
    disconnectDb: () => new Promise(() => {}),
  });
  proc.emit('SIGINT');
  assert.equal(await exited, 0);
  assert.deepEqual(steps, ['close server', 'exit 0']);
});

test('an unhandled rejection is logged and the app keeps running', async () => {
  const { proc, steps } = start();
  proc.emit('unhandledRejection', new Error('late'));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(steps, []);
});
