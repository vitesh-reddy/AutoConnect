export const QUEUE_KEY = 'autoconnect_staged_review_v1';

/** Someone a search found. */
export const person = (name, extra) => ({
  name,
  profileUrl: `https://www.linkedin.com/in/${name.toLowerCase().replaceAll(' ', '-')}`,
  headline: 'Designer',
  ...extra,
});

/** Someone in History. */
export const savedPerson = (id, name, status, extra) => ({
  _id: id,
  name,
  status,
  profileUrl: `https://www.linkedin.com/in/${id}/`,
  updatedAt: '2026-12-03T10:00:00.000Z',
  ...extra,
});

const ACME = { company: 'Acme', location: '', role: '', maxFetch: 50 };

/** What the tab keeps while people wait in Review, for the `session` option of `openApp`. */
export const stagedReview = (reviewData, { activeQuery = ACME, decisions = {} } = {}) => ({
  [QUEUE_KEY]: {
    reviewData: { freshProfiles: [], previouslyLater: [], previouslySkipped: [], ...reviewData },
    activeQuery,
    decisions,
    savedNotice: '',
  },
});
