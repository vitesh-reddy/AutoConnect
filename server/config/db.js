import mongoose from 'mongoose';
import { env, assertMongoUriConfigured } from './env.js';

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
    console.log('✅ Connected to MongoDB Atlas.');
    return true;
  } catch (err) {
    // Log message without printing MONGODB_URI credentials.
    console.error(`❌ MongoDB connection failed: ${err.message}`);
    return false;
  }
}

export async function disconnectDb() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.close();
  }
}
