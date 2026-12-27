import mongoose from 'mongoose';

export const DEFAULT_SETTINGS = {
  defaultMaxFetch: 50,
  minDelaySec: 15,
  maxDelaySec: 45,
  dailySoftLimit: 60,
};

export const SETTINGS_BOUNDS = {
  defaultMaxFetch: { min: 1, max: 150 },
  minDelaySec: { min: 5, max: 120 },
  maxDelaySec: { min: 5, max: 300 },
  dailySoftLimit: { min: 1, max: 200 },
};

const LIST_STATUSES = ['complete', 'partial', 'unreadable', 'skipped'];

/** Result of the last connections sync. Counts and a sentence built from them, never names or links (REQ-F21). */
const LastSyncSchema = new mongoose.Schema(
  {
    finishedAt: { type: Date, required: true },
    status: { type: String, enum: ['completed', 'aborted', 'failed'], required: true },
    message: { type: String, default: '' }, // The sentence `job_done` carried
    totalCount: { type: Number, default: 0 },
    acceptedCount: { type: Number, default: 0 },
    pendingCount: { type: Number, default: 0 },
    notPendingCount: { type: Number, default: 0 },
    uncheckedCount: { type: Number, default: 0 }, // "Couldn't check"
    invitationsRead: { type: Number, default: 0 },
    connectionsRead: { type: Number, default: 0 },
    invitationsList: { type: String, enum: LIST_STATUSES },
    connectionsList: { type: String, enum: LIST_STATUSES },
  },
  { _id: false }
);

const SettingsSchema = new mongoose.Schema(
  {
    key: { type: String, unique: true, default: 'global' },
    defaultMaxFetch: { type: Number, default: DEFAULT_SETTINGS.defaultMaxFetch, min: 1, max: 150 },
    minDelaySec: { type: Number, default: DEFAULT_SETTINGS.minDelaySec, min: 5, max: 120 },
    maxDelaySec: { type: Number, default: DEFAULT_SETTINGS.maxDelaySec, min: 5, max: 300 },
    dailySoftLimit: { type: Number, default: DEFAULT_SETTINGS.dailySoftLimit, min: 1, max: 200 },
    lastSync: { type: LastSyncSchema, default: null }, // Read through GET /api/connections, not /api/settings
  },
  { timestamps: true }
);

export const Settings = mongoose.models.Settings || mongoose.model('Settings', SettingsSchema);

export async function getOrCreateSettings() {
  const doc = await Settings.findOneAndUpdate(
    { key: 'global' },
    { $setOnInsert: { key: 'global', ...DEFAULT_SETTINGS } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
  return {
    defaultMaxFetch: doc.defaultMaxFetch,
    minDelaySec: doc.minDelaySec,
    maxDelaySec: doc.maxDelaySec,
    dailySoftLimit: doc.dailySoftLimit,
  };
}

export function validateSettingsUpdate(payload, current = DEFAULT_SETTINGS) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, error: 'Settings payload must be a JSON object.' };
  }

  const next = {
    defaultMaxFetch: current.defaultMaxFetch,
    minDelaySec: current.minDelaySec,
    maxDelaySec: current.maxDelaySec,
    dailySoftLimit: current.dailySoftLimit,
  };

  for (const [field, { min, max }] of Object.entries(SETTINGS_BOUNDS)) {
    if (payload[field] === undefined) continue;
    const raw = payload[field];
    // Number() alone would turn `true` into 1 and `[20]` into 20.
    const value = ['number', 'string'].includes(typeof raw) ? Number(raw) : NaN;
    if (!Number.isInteger(value) || value < min || value > max) {
      return {
        valid: false,
        error: `${field} must be an integer between ${min} and ${max}.`,
      };
    }
    next[field] = value;
  }

  if (next.minDelaySec > next.maxDelaySec) {
    return {
      valid: false,
      error: 'minDelaySec must be less than or equal to maxDelaySec.',
    };
  }

  return { valid: true, value: next };
}
