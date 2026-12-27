/** What LinkedIn says about an invitation. Only its own messages are compared with these, never what a member wrote. */

/** Only a warning: LinkedIn still accepts invitations. */
export const NEAR_LIMIT_RE = /\b(close to|near|nearing|approaching) (the |your )?(weekly )?invitation limit\b/i;

/** Reached. The look-behind leaves out what `NEAR_LIMIT_RE` finds. */
export const LIMIT_RE =
  /\b((?<!\b(close to|near|nearing|approaching) (the |your )?(weekly )?)(weekly )?invitation limit|reached the [^.\n]{0,40}limit|too many invitations|limit reached|you've reached the limit)\b/i;

export const PENDING_RE = /\b(invitation (is |has been )?pending|already pending|withdraw invitation)\b/i;
export const EMAIL_VERIFY_RE =
  /\b(how do you know|enter their email|verify this member knows you|email address to connect)\b/i;
export const NOT_SENT_RE =
  /\b(invitation ((was|could) ?)?not (be )?sent|(unable|failed) to (send|connect)|(couldn|can|wasn)['’]t (be )?sen[dt]|something went wrong)\b/i;
export const SENT_CONFIRMATION_RE = /\b(invitation sent|your invitation has been sent|invitation is pending)\b/i;
