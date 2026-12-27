/** First-connection failures, recovery through the UI's Retry, and runs a crash left unfinished. */
import { startTestDb, clearTestDb, stopTestDb } from '../test-helpers/db.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import net from 'net';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { connectDb, getDbState, retryFirstConnection } from '../config/db.js';
import { createApp } from '../index.js';
import { JobManager } from '../services/jobManager.js';
import { closeInterruptedRuns } from '../services/interruptedRuns.js';
import { Profile } from '../models/Profile.js';
import { Run } from '../models/Run.js';

let testDbUri;
let server;
let base;
const health = async () => {
  const res = await fetch(`${base}/api/health`);
  return res.text();
};

test.before(async () => {
  testDbUri = await startTestDb();
  server = http.createServer(createApp({ jobs: new JobManager() }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.beforeEach(clearTestDb);
test.after(async () => {
  env.mongoUri = '';
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await stopTestDb();
});

/** Stands between the app and the test database, so a test can take the database "down". */
async function startGate(uri) {
  const target = new URL(uri);
  const { hostname, port } = target;
  const state = { open: false };
  const gate = net.createServer((socket) => {
    socket.on('error', () => {});
    if (!state.open) return socket.destroy();
    const upstream = net.connect(Number(port), hostname);
    upstream.on('error', () => socket.destroy());
    socket.on('close', () => upstream.destroy());
    upstream.on('close', () => socket.destroy());
    socket.pipe(upstream).pipe(socket);
  });
  await new Promise((resolve) => gate.listen(0, '127.0.0.1', resolve));
  target.port = String(gate.address().port);
  return {
    uri: target.href,
    open: () => {
      state.open = true;
    },
    close: () => gate.close(),
  };
}

test('a failed first connection never shows the password, and Retry recovers once the database is up', async (t) => {
  const gate = await startGate(testDbUri);
  t.after(async () => {
    await mongoose.disconnect();
    gate.close();
    await mongoose.connect(testDbUri);
  });
  await mongoose.disconnect();
  const printed = [];
  for (const method of ['log', 'warn', 'error']) {
    t.mock.method(console, method, (...args) => printed.push(args.join(' ')));
  }

  env.mongoUri = 'mongodb+srv://bob:s3cret@';
  assert.equal(await connectDb(), false);
  const down = await health();
  assert.equal(JSON.parse(down).db, 'disconnected');
  assert.match(printed.join('\n'), /connection failed/i);
  assert.doesNotMatch(printed.join('\n') + down, /s3cret/);

  env.mongoUri = gate.uri;
  await retryFirstConnection(50);
  assert.equal(getDbState(), 'disconnected', 'gives up waiting long before the attempt itself ends');

  gate.open();
  assert.equal(JSON.parse(await health()).db, 'connected');
  const indexes = await Profile.collection.indexes();
  assert.ok(indexes.some((index) => index.key.profileUrl && index.unique));
});

test('runs a crash left "running" are closed, but recent and new ones are left alone', async () => {
  const minutesAgo = (n) => new Date(Date.now() - n * 60_000);
  const addRun = async (status, startedAt, updatedAt) => {
    const { insertedId } = await Run.collection.insertOne({
      status,
      startedAt,
      updatedAt,
      createdAt: startedAt,
      completedAt: null,
      abortReason: null,
      sentCount: 3,
      failedCount: 1,
    });
    return insertedId;
  };
  const crashed = await addRun('running', minutesAgo(90), minutesAgo(60));
  const onAnotherDevice = await addRun('running', minutesAgo(90), minutesAgo(2));
  const startedSinceBoot = await addRun('running', minutesAgo(20), minutesAgo(18));
  const finished = await addRun('completed', minutesAgo(90), minutesAgo(60));

  assert.equal(await closeInterruptedRuns(minutesAgo(30)), 1);

  const run = await Run.findById(crashed).lean();
  assert.equal(run.status, 'failed');
  assert.match(run.abortReason, /stopped before this run finished/);
  assert.ok(Math.abs(run.completedAt - minutesAgo(60)) < 5000, 'ended when it was last active');
  assert.equal(run.sentCount, 3);
  assert.equal(run.failedCount, 1);
  assert.equal((await Run.findById(onAnotherDevice).lean()).status, 'running');
  assert.equal((await Run.findById(startedSinceBoot).lean()).status, 'running');
  assert.equal((await Run.findById(finished).lean()).status, 'completed');
});
