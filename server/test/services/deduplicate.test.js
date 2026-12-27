import '../../test-helpers/testEnv.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Profile } from '../../models/Profile.js';
import { deduplicateProfiles } from '../../services/deduplicate.js';

test('deduplicateProfiles splits unseen, sent, accepted, later, skipped, failed, and filters invalid/dups', async () => {
  const originalFind = Profile.find;
  Profile.find = () => ({
    lean: async () => [
      { profileUrl: 'https://www.linkedin.com/in/sent-user', status: 'sent' },
      { profileUrl: 'https://www.linkedin.com/in/acc-user', status: 'accepted' },
      {
        _id: 'later1',
        profileUrl: 'https://www.linkedin.com/in/later-user',
        status: 'later',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        _id: 'skip1',
        profileUrl: 'https://www.linkedin.com/in/skip-user',
        status: 'skipped',
        skipNote: 'Recruiter',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        profileUrl: 'https://www.linkedin.com/in/fail-user',
        status: 'failed',
        errorReason: 'Email verification required',
      },
    ],
  });

  try {
    const empty = await deduplicateProfiles([]);
    assert.deepEqual(empty, {
      freshProfiles: [],
      previouslyLater: [],
      previouslySkipped: [],
      alreadySentCount: 0,
      totalScraped: 0,
    });

    const res = await deduplicateProfiles([
      { profileUrl: 'https://www.linkedin.com/company/google', name: 'Bad URL' },
      { profileUrl: 'https://in.linkedin.com/in/Fresh-User/', name: 'Fresh' },
      { profileUrl: '/in/fresh-user/', name: 'Fresh Dup' },
      { profileUrl: '/in/sent-user', name: 'Sent' },
      { profileUrl: '/in/acc-user', name: 'Acc' },
      { profileUrl: '/in/later-user', name: 'Later' },
      { profileUrl: '/in/skip-user', name: 'Skip' },
      { profileUrl: '/in/fail-user', name: 'Fail' },
    ]);

    assert.equal(res.totalScraped, 6);
    assert.equal(res.alreadySentCount, 2);
    assert.equal(res.previouslyLater.length, 1);
    assert.equal(res.previouslyLater[0].profileUrl, 'https://www.linkedin.com/in/later-user');
    assert.equal(res.previouslySkipped.length, 1);
    assert.equal(res.previouslySkipped[0].skipNote, 'Recruiter');
    assert.equal(res.freshProfiles.length, 2);
    assert.equal(res.freshProfiles[0].profileUrl, 'https://www.linkedin.com/in/fresh-user');
    assert.equal(res.freshProfiles[1].previousError, 'Email verification required');
  } finally {
    Profile.find = originalFind;
  }
});
