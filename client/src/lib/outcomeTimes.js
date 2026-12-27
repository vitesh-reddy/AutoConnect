const seenAt = new WeakMap(); // For each outcome, the time it reached this page.

/**
 * The server sends outcomes without a time, and replays them after a lost connection. Only one that follows its own
 * "visiting" step on this page has just happened, so only that one gets a time.
 */
export function noteOutcomeTime(previous, sendProgress) {
  const wasVisiting = previous?.state === 'visiting' && previous.profileUrl === sendProgress?.profileUrl;
  if (wasVisiting && sendProgress.state !== 'visiting') seenAt.set(sendProgress, new Date());
}

export const outcomeTime = (outcome) => seenAt.get(outcome);
