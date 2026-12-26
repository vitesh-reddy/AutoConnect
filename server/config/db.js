import mongoose from 'mongoose';
import { env, assertMongoUriConfigured } from './env.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('db');

export function getDbState() {
  return mongoose.connection.readyState === 1 ? 'connected' : 'disconnected';
}

export async function connectDb() {
  if (!assertMongoUriConfigured()) {
    return false;
  }
  if (mongoose.connection.readyState === 1) {
    return true;
  }

  try {
    await mongoose.connect(env.mongoUri, {
      serverSelectionTimeoutMS: 8000,
    });
    log.info('Connected to MongoDB Atlas');
    console.log('✅ Connected to MongoDB Atlas.');
    return true;
  } catch (err) {
    // Log message without printing MONGODB_URI credentials.
    log.error('MongoDB connection failed', { error: err });
    console.error(`❌ MongoDB connection failed: ${err.message}`);
    return false;
  }
}

export async function disconnectDb() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.close();
    log.info('Disconnected from MongoDB Atlas');
  }
}
