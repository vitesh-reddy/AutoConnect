import mongoose from 'mongoose';
import { env, assertMongoUriConfigured } from './env.js';
import { createLogger, redactString } from '../utils/logger.js';

const log = createLogger('db');

export function getDbState() {
  return mongoose.connection.readyState === 1 ? 'connected' : 'disconnected';
}

let connecting = null;
let hasConnected = false;

async function openConnection() {
  try {
    await mongoose.connect(env.mongoUri, {
      serverSelectionTimeoutMS: 8000,
    });
    hasConnected = true;
    log.info('Connected to MongoDB Atlas');
    console.log('✅ Connected to MongoDB Atlas.');
    return true;
  } catch (err) {
    // The driver quotes a malformed URI in full, password included.
    log.error('MongoDB connection failed', { error: err });
    console.error(`❌ MongoDB connection failed: ${redactString(err.message)}`);
    return false;
  }
}

export async function connectDb() {
  if (!assertMongoUriConfigured()) {
    return false;
  }
  if (mongoose.connection.readyState === 1) {
    return true;
  }
  connecting ??= openConnection().finally(() => {
    connecting = null;
  });
  return connecting;
}

/**
 * Tries again after a failed first connection, waiting only briefly for the result. Once a connection
 * has worked, the driver reconnects by itself and a second connect() would only add another client.
 */
export async function retryFirstConnection(waitMs = 3000) {
  if (hasConnected || !env.mongoUri || mongoose.connection.readyState === 1) return;
  let timer;
  const waited = new Promise((resolve) => {
    timer = setTimeout(resolve, waitMs);
  });
  await Promise.race([connectDb(), waited]);
  clearTimeout(timer);
}

export async function disconnectDb() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.close();
    log.info('Disconnected from MongoDB Atlas');
  }
}
