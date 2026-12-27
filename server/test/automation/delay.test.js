import '../../test-helpers/testEnv.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { interruptibleDelay, randomIntInclusive } from '../../automation/delay.js';

test('interruptibleDelay aborts immediately when signal fires', async () => {
  const controller = new AbortController();
  const ticks = [];
  const start = Date.now();
  setTimeout(() => controller.abort(), 50);

  await assert.rejects(() => interruptibleDelay(10, controller.signal, (rem) => ticks.push(rem)), {
    name: 'AbortError',
  });
  assert.ok(Date.now() - start < 1000);
  assert.equal(ticks[0], 10);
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
