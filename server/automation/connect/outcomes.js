/** How a visit to one person can end. `restart` means: open the profile again, nothing is decided yet. */
export const LIMIT_OUTCOME = { state: 'rate_limited', errorReason: 'Weekly invitation limit reached' };
export const SENT_OUTCOME = { state: 'sent', errorReason: null };
export const EMAIL_OUTCOME = { state: 'failed', errorReason: 'Email verification required' };
export const RESTART = { state: 'restart' };

/** Kept as failed, not sent: a retry looks for Pending first, so it is right whether or not the invitation went out. */
export const UNCONFIRMED_OUTCOME = {
  state: 'failed',
  errorReason: 'LinkedIn did not confirm this invite, so it may have gone out. A retry checks that first.',
  mayBeSent: true,
};

export const failed = (errorReason) => ({ state: 'failed', errorReason });
