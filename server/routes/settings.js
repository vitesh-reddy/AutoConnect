import express from 'express';
import { asyncRoute } from '../middleware/asyncRoute.js';
import { requireDb } from '../middleware/requireDb.js';
import { getOrCreateSettings, updateSettings, validateSettingsUpdate } from '../models/Settings.js';
import { httpError } from '../utils/httpError.js';

async function getSettings(_req, res) {
  res.json(await getOrCreateSettings());
}

async function putSettings({ body }, res) {
  const { valid, value, error } = validateSettingsUpdate(body, await getOrCreateSettings());
  if (!valid) throw httpError(400, 'INVALID_SETTINGS', error);
  res.json(await updateSettings(value));
}

export function createSettingsRouter() {
  const router = express.Router();
  router.use(requireDb);
  router.get('/', asyncRoute(getSettings));
  router.put('/', asyncRoute(putSettings));
  return router;
}
