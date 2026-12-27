import mongoose from 'mongoose';

const SearchContextSchema = new mongoose.Schema(
  {
    company: { type: String, default: '' },
    companyLocationOp: { type: String, enum: ['AND', 'OR'], default: 'AND' },
    location: { type: String, default: '' },
    locationRoleOp: { type: String, enum: ['AND', 'OR'], default: 'AND' },
    role: { type: String, default: '' },
    mode: { type: String, enum: ['AND', 'OR', 'CUSTOM'], default: 'AND' },
    queryPreview: { type: String, default: '' },
  },
  { _id: false }
);

const ProfileSchema = new mongoose.Schema(
  {
    profileUrl: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    name: { type: String, required: true, trim: true },
    headline: { type: String, default: '', trim: true },
    company: { type: String, default: '', trim: true },
    location: { type: String, default: '', trim: true },
    avatarUrl: { type: String, default: '', trim: true },
    degree: { type: String, default: '', trim: true },
    isVerified: { type: Boolean, default: false },
    snippet: { type: String, default: '', trim: true },
    mutualText: { type: String, default: '', trim: true },
    mutualAvatars: { type: [String], default: [] },
    status: {
      type: String,
      enum: ['sent', 'later', 'skipped', 'failed', 'accepted'],
      required: true,
    },
    skipNote: { type: String, default: '', maxlength: 500, trim: true },
    searchContext: { type: SearchContextSchema, default: () => ({}) },
    sentAt: { type: Date, default: null },
    acceptedAt: { type: Date, default: null }, // "Connected on" date; null when LinkedIn shows none
    inviteState: { type: String, enum: ['pending', 'not_pending', null], default: null }, // Set by sync on `sent` rows
    inviteCheckedAt: { type: Date, default: null }, // Last time a sync settled this person
    errorReason: { type: String, default: null },
  },
  { timestamps: true }
);

// `unique: true` above already creates the unique index on profileUrl.
ProfileSchema.index({ status: 1, updatedAt: -1 });
ProfileSchema.index({ status: 1, sentAt: -1 });

export const Profile = mongoose.models.Profile || mongoose.model('Profile', ProfileSchema);
