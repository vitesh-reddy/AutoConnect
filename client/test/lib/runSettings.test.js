import test from 'node:test';
import assert from 'node:assert/strict';
import {
  changedSendSettings,
  dropSavedEdits,
  exceedsSoftCap,
  maxFetchError,
  mergeRunEdits,
  sendSettingsError,
  toRunConfig,
  updateRunEdits,
} from '../../src/lib/runSettings.js';

const valid = { minDelaySec: 15, maxDelaySec: 45, dailySoftLimit: 60 };

test('max fetch accepts whole numbers from 1 to 150', () => {
  for (const ok of [1, 150, '50']) assert.equal(maxFetchError(ok), '');
  for (const bad of [0, 151, 1.5, '', null, 'abc']) assert.notEqual(maxFetchError(bad), '', String(bad));
});

test('send settings accept their documented bounds', () => {
  assert.equal(sendSettingsError(valid), '');
  assert.equal(sendSettingsError({ minDelaySec: '5', maxDelaySec: '5', dailySoftLimit: '1' }), '');
  assert.equal(sendSettingsError({ minDelaySec: 120, maxDelaySec: 300, dailySoftLimit: 200 }), '');
});

test('settings errors name the field that is wrong, in a full sentence', () => {
  const check = (error, start) => {
    assert.match(error, start);
    assert.match(error, /\.$/); // Starting a send adds a second sentence to it.
  };
  for (const maxFetch of ['', 0, 151]) check(maxFetchError(maxFetch), /^People to find must be .* from 1 to 150/);
  for (const minDelaySec of ['', 4, 121, 7.5])
    check(
      sendSettingsError({ ...valid, minDelaySec }),
      /^Wait between invites: the first number must be .* from 5 to 120/
    );
  for (const maxDelaySec of ['', 301, 14])
    check(
      sendSettingsError({ ...valid, maxDelaySec }),
      /^Wait between invites: the second number must be .* up to 300/
    );
  for (const dailySoftLimit of ['', 0, 201])
    check(sendSettingsError({ ...valid, dailySoftLimit }), /^Daily invite limit must be .* from 1 to 200/);
});

test('only settings that differ from the saved ones are saved, as numbers', () => {
  const saved = { ...valid, defaultMaxFetch: 50 };
  assert.equal(changedSendSettings({ ...valid, minDelaySec: '15', maxFetch: '20' }, saved), null);
  assert.deepEqual(changedSendSettings({ ...valid, maxDelaySec: '90' }, saved), { ...valid, maxDelaySec: 90 });
});

test('the 24h warning appears above the limit, not at it', () => {
  assert.equal(exceedsSoftCap({ sentLast24h: 50, dailySoftLimit: 60 }, 10), false);
  assert.equal(exceedsSoftCap({ sentLast24h: 50, dailySoftLimit: '60' }, 11), true);
});

const saved = { defaultMaxFetch: 40, minDelaySec: 20, maxDelaySec: 50, dailySoftLimit: 30 };
const shownAfterLoad = (stored, typed = {}) => toRunConfig(saved, mergeRunEdits(stored, typed, saved));

test('unsaved run settings come back after a reload, on top of the saved ones', () => {
  const stored = { minDelaySec: '90', maxDelaySec: '120', dailySoftLimit: '8' };
  const shown = shownAfterLoad(stored);
  assert.deepEqual(shown, { maxFetch: 40, minDelaySec: '90', maxDelaySec: '120', dailySoftLimit: '8' });
  assert.equal(exceedsSoftCap({ sentLast24h: 5, dailySoftLimit: shown.dailySoftLimit }, 10), true);
  assert.deepEqual(shownAfterLoad({ maxDelaySec: '90' }), {
    maxFetch: 40,
    minDelaySec: 20,
    maxDelaySec: '90',
    dailySoftLimit: 30,
  });
});

test('stored run settings that fail the checks fall back to the saved ones', () => {
  const defaults = toRunConfig(saved);
  for (const stored of [
    null,
    {},
    { maxFetch: 151, minDelaySec: 4, maxDelaySec: 301, dailySoftLimit: 0 },
    { maxFetch: true, minDelaySec: [30], maxDelaySec: {}, dailySoftLimit: null },
    { maxFetch: '', minDelaySec: '', maxDelaySec: '', dailySoftLimit: 'x' },
    { minDelaySec: 90, maxDelaySec: 60 },
    { minDelaySec: 90 }, // Above the saved maximum.
    { unknown: 1 },
  ]) {
    assert.deepEqual(shownAfterLoad(stored), defaults, JSON.stringify(stored));
  }
  assert.deepEqual(shownAfterLoad({ minDelaySec: 90, maxDelaySec: 60, dailySoftLimit: 8 }), {
    ...defaults,
    dailySoftLimit: 8,
  });
});

test('settings that load late only fill in what was not typed in the meantime', () => {
  const typed = updateRunEdits({}, (config) => ({ ...config, maxFetch: '12' }), null);
  assert.deepEqual(shownAfterLoad(null, typed), { ...toRunConfig(saved), maxFetch: '12' });
  assert.equal(shownAfterLoad({ maxFetch: '99', dailySoftLimit: '8' }, typed).maxFetch, '12');
  assert.equal(shownAfterLoad({ maxFetch: '99', dailySoftLimit: '8' }, typed).dailySoftLimit, '8');
});

test('a value typed before the settings load is kept even if it equals the built-in one', () => {
  const type = (maxFetch) => (config) => ({ ...config, maxFetch });
  const typed = updateRunEdits(updateRunEdits({}, type('5'), null), type('50'), null);
  assert.equal(shownAfterLoad(null, typed).maxFetch, '50');
});

test('a value that is saved, or typed back to the saved one, is no longer an unsaved edit', () => {
  const edits = updateRunEdits({}, (config) => ({ ...config, minDelaySec: '25', dailySoftLimit: '8' }), saved);
  assert.deepEqual(edits, { minDelaySec: '25', dailySoftLimit: '8' });
  assert.deepEqual(
    updateRunEdits(edits, (config) => ({ ...config, minDelaySec: '20' }), saved),
    { dailySoftLimit: '8' }
  );
  assert.deepEqual(dropSavedEdits(edits, { ...saved, minDelaySec: 25 }), { dailySoftLimit: '8' });
  assert.deepEqual(updateRunEdits(edits, (config) => ({ ...config, dailySoftLimit: '' }), saved).dailySoftLimit, '');
});
