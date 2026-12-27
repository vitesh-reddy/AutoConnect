/**
 * The interface words that rendered tests look for, in one place to update.
 * Written out instead of imported from the app: a test that reads the app's own constant accepts any wording.
 */
export const WORDS = {
  syncNow: 'Sync now',
  stop: 'Stop sync',
  resume: 'Resume',
  runningBlock: 'Current run',
  resultBlock: 'Last sync',
  stateFilter: 'Show people by answer',
  searchBox: 'Search by name, headline or company',
  readingInvitations: 'Reading page 1 of 2: Sent invitations',
  peopleChecked: (settled, total) => `${settled} of ${total} people checked`,
  announceRunning: 'Sync is running.',
  announcePaused: (whatToDo) => `Sync paused. ${whatToDo}`,
  lostContact:
    'Lost contact with this sync. What it found is saved. If Connections shows no newer result, sync again.',
  compareBoth: 'Compare these numbers with the ones LinkedIn shows.',
  couldNotStart: 'Could not start the sync',
  couldNotStop: 'Could not stop the sync',
  state: { accepted: 'Accepted', pending: 'Still pending', notPending: 'No longer pending' },
  notPendingMeans:
    'No longer pending means the invite is no longer in your Sent list and the person is not in your ' +
    'Connections. It may have been turned down or withdrawn, or it expired. LinkedIn does not say which.',
  acceptedDateUnknown: 'Date not known',
  decisionFor: (name) => `Decision for ${name}`,
  later: 'Later',
};
