import mongoose from 'mongoose';
import { SEARCH_FIELDS } from './searchFields.js';

const RunSchema = new mongoose.Schema(
  {
    startedAt: { type: Date, required: true, default: Date.now },
    completedAt: { type: Date, default: null },
    searchParams: { ...SEARCH_FIELDS, maxFetch: { type: Number, default: 50 } },
    fetchedCount: { type: Number, default: 0 },
    targetCount: { type: Number, default: 0 },
    sentCount: { type: Number, default: 0 },
    laterCount: { type: Number, default: 0 },
    skippedCount: { type: Number, default: 0 },
    failedCount: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ['running', 'completed', 'aborted', 'failed', 'rate_limited'],
      default: 'running',
    },
    abortReason: { type: String, default: null },
  },
  { timestamps: true }
);

RunSchema.index({ startedAt: -1 });

export const Run = mongoose.models.Run || mongoose.model('Run', RunSchema);
