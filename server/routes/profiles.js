import express from 'express';
import mongoose from 'mongoose';
import { asyncRoute } from '../middleware/asyncRoute.js';
import { requireDb } from '../middleware/requireDb.js';
import { Profile } from '../models/Profile.js';
import { MAX_NOTE_LENGTH, saveAsSkipped, saveForLater } from '../services/profileDecisions.js';
import { listProfiles } from '../services/profileList.js';
import { httpError } from '../utils/httpError.js';
import { createLogger } from '../utils/logger.js';
import { readLimit, readPage } from '../utils/paging.js';

const log = createLogger('profiles');

const MAX_BULK_IDS = 500;
/** People who were invited or accepted are never moved or removed. */
const ACTIONABLE_STATUSES = ['later', 'failed', 'skipped'];

function parseIds(rawIds) {
  const fail = (message) => {
    throw httpError(400, 'INVALID_IDS', message);
  };
  if (!Array.isArray(rawIds) || rawIds.length === 0) fail('ids must be a non-empty array.');
  if (rawIds.length > MAX_BULK_IDS) fail(`Cannot update more than ${MAX_BULK_IDS} profiles at once.`);
  const ids = new Set(rawIds.map((raw) => String(raw || '').trim()));
  for (const id of ids) {
    if (!mongoose.isValidObjectId(id)) fail(`Invalid profile ID: ${id || '(empty)'}.`);
  }
  return [...ids].map((id) => new mongoose.Types.ObjectId(id));
}

function parseNote(rawNote) {
  const note = String(rawNote ?? '').trim();
  if (note.length > MAX_NOTE_LENGTH) {
    throw httpError(400, 'NOTE_TOO_LONG', `skipNote cannot exceed ${MAX_NOTE_LENGTH} characters.`);
  }
  return note;
}

async function getProfiles({ query }, res) {
  const text = (value) => String(value || '').trim();
  const choice = (value) => String(value || '').toLowerCase();
  const list = await listProfiles({
    status: choice(query.status),
    q: text(query.q),
    company: text(query.company),
    location: text(query.location),
    range: choice(query.range),
    sort: choice(query.sort),
    page: readPage(query),
    limit: readLimit(query),
  });
  res.json(list);
}

async function saveDecisions(req, res) {
  const { laterProfiles, skippedProfiles, searchContext } = req.body || {};
  const later = Array.isArray(laterProfiles) ? laterProfiles : [];
  const skipped = Array.isArray(skippedProfiles) ? skippedProfiles : [];
  if (later.length === 0 && skipped.length === 0) {
    throw httpError(400, 'EMPTY_DECISIONS', 'Provide at least one profile in laterProfiles or skippedProfiles.');
  }
  const [savedLaterCount, savedSkippedCount] = await Promise.all([
    saveForLater(later, searchContext),
    saveAsSkipped(skipped, searchContext),
  ]);
  res.json({ savedLaterCount, savedSkippedCount });
}

async function bulkUpdate(req, res) {
  const { ids: rawIds, status, skipNote } = req.body || {};
  const ids = parseIds(rawIds);
  if (status !== 'later' && status !== 'skipped') {
    throw httpError(400, 'INVALID_STATUS', 'status must be "later" or "skipped".');
  }
  const fields = { status, errorReason: null };
  if (status === 'later') fields.skipNote = '';
  else if (skipNote !== undefined) fields.skipNote = parseNote(skipNote);

  const { matchedCount, modifiedCount } = await Profile.updateMany(
    { _id: { $in: ids }, status: { $in: ACTIONABLE_STATUSES } },
    { $set: fields }
  );
  log.info('Bulk updated profiles', { status, requested: ids.length, updatedCount: modifiedCount });
  res.json({ matchedCount, updatedCount: modifiedCount });
}

async function bulkDelete(req, res) {
  const ids = parseIds(req.body?.ids);
  const { deletedCount } = await Profile.deleteMany({ _id: { $in: ids }, status: { $in: ACTIONABLE_STATUSES } });
  log.info('Bulk deleted profiles', { requested: ids.length, deletedCount });
  res.json({ deletedCount });
}

async function updateNote(req, res) {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) throw httpError(400, 'INVALID_ID', 'Invalid profile ID.');
  const { skipNote } = req.body || {};
  if (skipNote === undefined) throw httpError(400, 'EMPTY_UPDATE', 'Provide a skipNote to update.');

  const fields = { skipNote: parseNote(skipNote) };
  const updated = await Profile.findByIdAndUpdate(id, { $set: fields }, { returnDocument: 'after' }).lean();
  if (!updated) throw httpError(404, 'NOT_FOUND', 'Profile not found.');
  res.json(updated);
}

export function createProfilesRouter() {
  const router = express.Router();
  router.use(requireDb);
  router.get('/', asyncRoute(getProfiles));
  router.post('/save-decisions', asyncRoute(saveDecisions));
  router.post('/bulk-update', asyncRoute(bulkUpdate));
  router.post('/bulk-delete', asyncRoute(bulkDelete));
  router.patch('/:id', asyncRoute(updateNote));
  return router;
}
