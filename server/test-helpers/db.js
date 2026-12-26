/**
 * Throwaway local MongoDB for tests. The URI always comes from mongodb-memory-server, never
 * from the environment, so tests cannot reach the developer's Atlas cluster.
 * The first run downloads a mongod binary into node_modules/.cache.
 */
import './testEnv.js';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

let mongod = null;

function assertLoopback(host) {
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(`Refusing to run database tests against non-local host "${host}"`);
  }
}

/** Starts mongod, connects the shared mongoose instance and builds every model's indexes. */
export async function startTestDb() {
  mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri('autoconnect_test');
  assertLoopback(new URL(uri).hostname);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
  assertLoopback(mongoose.connection.host);
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  return uri;
}

/** Empties every collection but keeps the indexes. Call it from `beforeEach`. */
export async function clearTestDb() {
  assertLoopback(mongoose.connection.host);
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
}

export async function stopTestDb() {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
  mongod = null;
}
