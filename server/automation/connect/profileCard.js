import { SELECTORS } from '../selectors.js';
import { isSamePerson, pickOwnConnect } from './connectControl.js';
import { cardHandles, orElse, poll, trackNew, visibleHandles } from './elements.js';

/** The section holding the target's own name and action buttons, or null. */
export async function findTopCard(page, profile) {
  const cardOf = async (heading) => {
    const card = await orElse(heading.$(SELECTORS.closestSection), null);
    return card && { card, name: (await orElse(heading.innerText(), '')).trim() };
  };

  for (const heading of await visibleHandles(page, SELECTORS.profileHeading)) {
    const found = await cardOf(heading);
    if (found) return found;
  }

  const title = (await orElse(page.title(), '')).replace(/^\(\d+\+?\)\s*/, '');
  for (const heading of await visibleHandles(page, SELECTORS.profileHeadingByName)) {
    const text = await orElse(heading.innerText(), '');
    if (isSamePerson(text, profile.name) || isSamePerson(text, title)) {
      const found = await cardOf(heading);
      if (found) return found;
    }
  }
  return null;
}

export async function isPendingOnCard(page, profile) {
  const top = await findTopCard(page, profile);
  return Boolean(top && (await cardHandles(top.card, SELECTORS.primaryPending)).length);
}

/** Some profiles keep Connect, Pending or Remove connection in the "More" menu of the card. */
export async function readMoreMenu(page, card, owner, ctx) {
  const [moreBtn] = await cardHandles(card, SELECTORS.moreButton);
  if (!moreBtn) return null;

  // LinkedIn can render the menu outside the card, so recognise it by having just appeared.
  const newMenus = await trackNew(page, SELECTORS.menuScope);
  await orElse(moreBtn.click({ timeout: 5000 }), null);
  const menu = await poll(page, ctx, 2000, async () => (await newMenus())[0]);
  if (!menu) return null;

  let refused = false;
  const entry = await poll(page, ctx, 1200, async () => {
    if ((await visibleHandles(menu, SELECTORS.menuRemoveConnection)).length) return { state: 'already_connected' };
    if ((await visibleHandles(menu, SELECTORS.menuPending)).length) return { state: 'already_pending' };
    const connect = await pickOwnConnect(await visibleHandles(menu, SELECTORS.menuConnect), owner);
    refused = connect.refused;
    return connect.el ? { connect } : null;
  });
  return entry || { refused };
}
