import mongoose from 'mongoose';

const RunSchema = new mongoose.Schema(
  {
    startedAt: { type: Date, required: true, default: Date.now },
    completedAt: { type: Date, default: null },
    searchParams: {
      company: { type: String, default: '' },
      companyLocationOp: { type: String, enum: ['AND', 'OR'], default: 'AND' },
      location: { type: String, default: '' },
      locationRoleOp: { type: String, enum: ['AND', 'OR'], default: 'AND' },
      role: { type: String, default: '' },
      mode: { type: String, enum: ['AND', 'OR', 'CUSTOM'], default: 'AND' },
      queryPreview: { type: String, default: '' },
      maxFetch: { type: Number, default: 50 },
    },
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
