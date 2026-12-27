import '../../test-helpers/testEnv.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { JobManager } from '../../services/jobManager.js';

test('JobManager enforces 409 lock and resolves pause/resume and abort cleanly', async () => {
  const manager = new JobManager();
  let paused = false;
  let resumed = false;

  const { jobId } = manager.startJob({
    type: 'fetch',
    runner: async ({ requestManualAttention, emit }) => {
      emit('fetch_progress', { collected: 1, target: 1, page: 1 });
      paused = true;
      await requestManualAttention({ reason: 'login_required', message: 'Sign in' });
      resumed = true;
    },
  });

  assert.throws(
    () => manager.startJob({ type: 'send', runner: async () => {} }),
    (err) => err.status === 409 && err.code === 'JOB_CONFLICT'
  );

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(paused, true);
  assert.equal(manager.getActiveJobSummary().state, 'paused_for_attention');

  manager.resumeJob(jobId);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(resumed, true);
  assert.equal(manager.getActiveJobSummary(), null);

  // Abort while paused must never deadlock.
  const second = manager.startJob({
    type: 'send',
    runner: async ({ requestManualAttention }) => {
      await requestManualAttention({ reason: 'captcha_frame', message: 'Solve' });
    },
  });
  await new Promise((r) => setTimeout(r, 20));
  manager.abortJob(second.jobId);
  await manager.abortActiveJob();
  assert.equal(manager.getActiveJobSummary(), null);
});

test('JobManager covers error handling, 404/409 guards, SSE replay, and close cleanup', async () => {
  const manager = new JobManager();

  assert.throws(
    () => manager.resumeJob('nope'),
    (e) => e.status === 404
  );
  assert.throws(
    () => manager.abortJob('nope'),
    (e) => e.status === 404
  );

  const { jobId } = manager.startJob({
    type: 'fetch',
    runner: async ({ emit }) => {
      for (let i = 0; i < 260; i++) emit('fetch_progress', { i });
      throw new Error('boom');
    },
  });

  await new Promise((r) => setTimeout(r, 30));
  assert.equal(manager.getActiveJobSummary(), null);

  // Replay buffer caps at 250 events and ends with job_done failed
  const written = [];
  let closeCb;
  const mockReq = {
    on: (evt, cb) => {
      if (evt === 'close') closeCb = cb;
    },
  };
  const mockRes = {
    setHeader() {},
    flushHeaders() {},
    write(chunk) {
      written.push(chunk);
    },
  };
  manager.subscribe(jobId, mockReq, mockRes);
  assert.equal(written.length, 250);
  assert.ok(written[written.length - 1].includes('event: job_done'));
  assert.ok(written[written.length - 1].includes('"status":"failed"'));
  closeCb();

  // Missing job returns 404 JSON
  let statusCode = 200;
  let body;
  manager.subscribe('missing', mockReq, {
    status(c) {
      statusCode = c;
      return this;
    },
    json(b) {
      body = b;
      return this;
    },
  });
  assert.equal(statusCode, 404);
  assert.equal(body.code, 'JOB_NOT_FOUND');

  // Resuming non-paused running job returns 409
  const active = manager.startJob({
    type: 'fetch',
    runner: async ({ signal }) => {
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    },
  });
  assert.throws(
    () => manager.resumeJob(active.jobId),
    (e) => e.status === 409 && e.code === 'JOB_NOT_PAUSED'
  );
  assert.equal(manager.abortJob(active.jobId).status, 'aborting');
  await manager.abortActiveJob();
  assert.equal(manager.abortJob(active.jobId).status, 'idle');
});
