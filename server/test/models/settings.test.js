import '../../test-helpers/testEnv.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, validateSettingsUpdate } from '../../models/Settings.js';

test('validateSettingsUpdate enforces bounds and minDelaySec <= maxDelaySec', () => {
  assert.deepEqual(validateSettingsUpdate({ defaultMaxFetch: 80 }, DEFAULT_SETTINGS), {
    valid: true,
    value: { defaultMaxFetch: 80, minDelaySec: 15, maxDelaySec: 45, dailySoftLimit: 60 },
  });

  assert.equal(validateSettingsUpdate({ minDelaySec: 50, maxDelaySec: 30 }, DEFAULT_SETTINGS).valid, false);
  assert.equal(validateSettingsUpdate({ defaultMaxFetch: 0 }, DEFAULT_SETTINGS).valid, false);
  assert.equal(validateSettingsUpdate({ defaultMaxFetch: 151 }, DEFAULT_SETTINGS).valid, false);
  assert.equal(validateSettingsUpdate({ minDelaySec: 4 }, DEFAULT_SETTINGS).valid, false);
  assert.equal(validateSettingsUpdate({ maxDelaySec: 301 }, DEFAULT_SETTINGS).valid, false);
  assert.equal(validateSettingsUpdate({ dailySoftLimit: 201 }, DEFAULT_SETTINGS).valid, false);
  assert.equal(validateSettingsUpdate({ defaultMaxFetch: 12.5 }, DEFAULT_SETTINGS).valid, false);
});
