import mongoose from 'mongoose';
import { SEARCH_FIELDS } from './searchFields.js';

const SearchContextSchema = new mongoose.Schema(SEARCH_FIELDS, { _id: false });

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
    acceptedAt: { type: Date, default: null }, // Null when LinkedIn shows no date
    inviteState: { type: String, enum: ['pending', 'not_pending', null], default: null }, // Only for `sent`, set by a sync
    inviteCheckedAt: { type: Date, default: null }, // When a sync last found an answer
    errorReason: { type: String, default: null },
  },
  { timestamps: true }
);

ProfileSchema.index({ status: 1, updatedAt: -1 });
ProfileSchema.index({ status: 1, sentAt: -1 });

export const Profile = mongoose.models.Profile || mongoose.model('Profile', ProfileSchema);
