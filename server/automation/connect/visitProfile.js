import { createLogger } from '../../utils/logger.js';
import { normalizeLinkedInUrl } from '../../utils/normalizeUrl.js';
import { ensureAuthenticated } from '../checkpoint.js';
import { SELECTORS } from '../selectors.js';
import { isSamePerson, pickOwnConnect } from './connectControl.js';
import { cardHandles, orElse, poll, readNotices, visibleHandles } from './elements.js';
import { closeLimitWarning, sendInvite } from './inviteDialog.js';
import { LIMIT_RE } from './inviteWords.js';
import { LIMIT_OUTCOME, SENT_OUTCOME, UNCONFIRMED_OUTCOME, failed } from './outcomes.js';
import { findTopCard, isPendingOnCard, readMoreMenu } from './profileCard.js';

const log = createLogger('connect');

/** How often one person is started again after LinkedIn asked for a login or a check. */
const MAX_RESTARTS = 3;

async function processSingleProfile(page, profile, ctx) {
  if (LIMIT_RE.test((await readNotices(page)).join('\n'))) {
    if (!ctx.isUnconfirmed) return LIMIT_OUTCOME;
    // The click before the pause may have sent this one. The next person meets the limit too, which ends the run.
    return (await poll(page, ctx, 3000, () => isPendingOnCard(page, profile))) ? SENT_OUTCOME : UNCONFIRMED_OUTCOME;
  }

  const target = normalizeLinkedInUrl(profile.profileUrl);
  const landed = normalizeLinkedInUrl(page.url());
  const owner = { keys: [target, landed].filter(Boolean), names: [] };
  const findOwnLink = async () =>
    pickOwnConnect(await visibleHandles(page, SELECTORS.inviteLink), { ...owner, names: [] });

  const top = await poll(page, ctx, 3000, () => findTopCard(page, profile));
  await closeLimitWarning(page, ctx);
  owner.names = [top?.name, profile.name].filter(Boolean);
  ctx.names = owner.names;
  // LinkedIn redirects a renamed slug to the current one; accept it only for the same person.
  if (landed !== target && profile.name && !isSamePerson(top?.name, profile.name)) {
    return failed('LinkedIn redirected to a different profile');
  }

  let refused = false;
  const direct = await poll(page, ctx, 2500, async () => {
    if (top && (await cardHandles(top.card, SELECTORS.primaryPending)).length) return { state: 'already_pending' };
    const link = await findOwnLink();
    if (link.el) return { connect: link };
    if (!top) return null;
    const connect = await pickOwnConnect(await cardHandles(top.card, SELECTORS.primaryConnect), owner);
    refused = connect.refused;
    if (connect.el) return { connect };
    if ((await cardHandles(top.card, SELECTORS.primaryFirstDegree)).length) return { state: 'already_connected' };
    return null;
  });

  const entry = direct || (top && (await readMoreMenu(page, top.card, owner, ctx)));
  if (entry?.connect) {
    log.debug('Using Connect control', { fromMenu: !direct, url: page.url() });
    return sendInvite(page, entry.connect, profile, ctx);
  }
  if (!direct) await orElse(page.keyboard.press('Escape'), null);

  if (entry?.state === 'already_pending') {
    return { state: 'already_pending', errorReason: 'Already pending on LinkedIn' };
  }
  // Message alone proves nothing (Open Profile and InMail show it to strangers too).
  if (entry?.state === 'already_connected') return { state: 'already_connected', errorReason: null };
  if (refused || entry?.refused) return failed('Could not confirm that the Connect button belongs to this profile');
  return failed('Connect button unavailable');
}

/** Opens the profile, returning to it if signing in left the browser somewhere else. */
async function openProfile(page, profile, ctx) {
  const target = normalizeLinkedInUrl(profile.profileUrl);
  let retried = false;
  while (true) {
    await page.goto(profile.profileUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(1500 * ctx.waitScale);
    const paused = await ensureAuthenticated(page, ctx);
    const landed = normalizeLinkedInUrl(page.url());
    if (landed === target || (landed && !paused)) return;
    if (paused) continue;
    if (retried) throw new Error('LinkedIn did not open this profile');
    retried = true;
  }
}

/** Visits one person and invites them. `ctx` remembers whether something was clicked that may have sent the invitation. */
export async function visitProfile(page, profile, ctx) {
  for (let restarts = 0; restarts <= MAX_RESTARTS; restarts++) {
    const retriggered = ctx.inviteTriggered;
    const wasUnconfirmed = ctx.isUnconfirmed;
    await openProfile(page, profile, ctx);
    const outcome = await processSingleProfile(page, profile, ctx);
    if (outcome.state === 'restart') {
      await ensureAuthenticated(page, ctx);
      continue;
    }
    // It was not Pending before our click, so this is the invitation we sent before the pause.
    if (outcome.state === 'already_pending' && retriggered) return SENT_OUTCOME;
    // This visit could not tell what became of the click before the pause.
    if (outcome.state === 'failed' && wasUnconfirmed && ctx.isUnconfirmed) return UNCONFIRMED_OUTCOME;
    return outcome;
  }
  return ctx.isUnconfirmed ? UNCONFIRMED_OUTCOME : failed('LinkedIn kept interrupting this profile');
}
