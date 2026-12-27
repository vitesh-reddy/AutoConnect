/**
 * The two list pages of a sync, and the words that give a row its meaning.
 * Rows are found by structure, so these are matched against labels and short texts, not markup.
 */
export const SYNC_PAGES = {
  invitations: {
    url: 'https://www.linkedin.com/mynetwork/invitation-manager/sent/',
    // Proof that a row is what this page lists: a control with this label…
    evidenceControl: /^withdraw\b/i,
    // …or a short text with a date.
    evidenceDate: null,
    // A control or label like this makes the row something else, whatever other evidence it has.
    offer: /^\W*(connect|follow)\b|^invite\b.*\bto connect\b/i,
    // The list's own total. The first pattern that is on the page counts; "500+" is a lower bound.
    totals: [
      /^people \((\d[\d.,\s]*)\+?\)$/i,
      /^(?:sent|invitations) \((\d[\d.,\s]*)\+?\)$/i,
      /^(\d[\d.,\s]*)\+? (?:sent|pending) invitations?$/i,
    ],
    // The whole message: "No invitations found, please refresh" is not an empty list.
    empty:
      /^((you (have no|don['’]t have any|do not have any)|no) (sent |pending |outstanding )?invitations( yet| to show)?|you (haven['’]t|have not) sent any (connection )?(invitations|requests)( yet)?|people \(0\))[.!]?$/i,
  },
  connections: {
    url: 'https://www.linkedin.com/mynetwork/invite-connect/connections/',
    evidenceControl: /^(send (a )?message|message)\b/i,
    evidenceDate: /^connected on\s*(.{0,30}\d.{0,30})$/i,
    offer: /^\W*(connect|follow|pending|withdraw)\b|^invite\b.*\bto connect\b/i,
    totals: [/^(\d[\d.,\s]*)\+? connections?$/i, /^connections \((\d[\d.,\s]*)\+?\)$/i],
    empty: /^((you (have no|don['’]t have any|do not have any)|no) connections( yet| to show)?|0 connections)[.!]?$/i,
  },
};

export const SYNC_WORDS = {
  // <html lang>. The other patterns only know English.
  english: /^en(?![a-z])/i,
  // Right after a link to a profile: the link names a mutual connection in somebody else's row…
  mention:
    /^((and|&) \d[\d.,]*\+? (others?|more)\b|,.{1,80}? (and|&) \d[\d.,]*\+? (others|other mutual|more)\b|(and\b|&|,).{1,80}\b(is|are)\b.{0,20}\bmutual\b|(is|are) (a )?mutual connections?\b)/i,
  // …or the link holds the whole sentence.
  mentionLink: /\b(is a|are|other) mutual connections?$/i,
  // Words of a picture's description that are nobody's name. Keep out words that are also surnames (More, Day, Week).
  nameless: ['view', 'profile', 'photo', 'picture', 'image', 'of', 's'],
  // Words of a button's label that are nobody's name either.
  labelWords: [
    'withdraw',
    'send',
    'sent',
    'message',
    'pending',
    'invitation',
    'invitations',
    'invite',
    'request',
    'connection',
    'connect',
    'a',
    'an',
    'the',
    'this',
    'your',
    'to',
    'for',
    'from',
    'with',
    'and',
    'member',
    'person',
    'ago',
    'minute',
    'minutes',
    'hour',
    'hours',
    'day',
    'days',
    'week',
    'weeks',
    'month',
    'months',
    'year',
    'years',
    'in',
    'on',
    'open',
    'opens',
    'new',
    'window',
    'tab',
    'dialog',
    'menu',
    'private',
    'more',
    'options',
  ],
  // Outside the rows: more is coming, or failed to come.
  unfinished:
    /\b(loading|try again|retry|please refresh|refresh th(e|is) page|try refreshing|something went wrong)\b|\b(could not|couldn['’]t|cannot|can['’]t|unable to|failed to) load\b/i,
};

export const SYNC_CONTROLS = {
  // The only thing the sync may click: a button whose whole text is one of these…
  pagination: /^(load|show) more( (results|connections|invitations))?$/i,
  // …unless anything about it mentions one of these. The noun in "Load more connections" is fine.
  neverClick: /withdraw|remov|messag|connect(?!ions?\b)|follow/i,
  // Never clicked, but its presence means the list may go on.
  otherPagination: /^(?!.*\bfilters?\b)((load|show|see|view)\b.*\b(more|all)\b|next\b|.*\bolder\b)/i,
};

/** `/in/ACoAA…` links identify a member without saying which saved profile they are. Takes a normalized slug. */
export function isIdStyleSlug(slug) {
  return /^ac[ow]aa/.test(slug);
}
