import { interruptibleDelay } from '../delay.js';
import { findFirstVisible } from '../page.js';
import { SELECTORS } from '../selectors.js';

/** "Acme Pvt. Ltd." and "Acme" are one company; "Acme" and "Acme Labs" are not. */
function companyKey(name) {
  const words = name
    .toLowerCase()
    .replace(/[.,()]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  while (
    words.length > 1 &&
    /^(inc|incorporated|llc|llp|ltd|limited|pvt|private|plc|corp|corporation|gmbh)$/.test(words.at(-1))
  ) {
    words.pop();
  }
  return words.join(' ');
}

/** The suggestion for the company itself. A similar name would fill Review with another company's people. */
async function findCompanyOption(page, companyName) {
  const target = companyKey(companyName);
  for (const selector of SELECTORS.searchTypeaheadOption) {
    const options = page.locator(selector);
    const count = await options.count().catch(() => 0);
    for (let i = 0; i < Math.min(count, 8); i++) {
      const option = options.nth(i);
      const text = await option.innerText().catch(() => '');
      const [name] = text.trim().split('\n'); // The next line is "Company • Industry".
      if (companyKey(name) === target) return option;
    }
  }
  return null;
}

/**
 * Chooses a company in LinkedIn's own "Current companies" filter. As a keyword its name would also find people who
 * only mention it. Returns false when the company is not offered.
 */
export async function applyCompanyFilter(page, companyName, { signal, waitScale }) {
  const find = (selectors) => findFirstVisible(page, selectors, 2500 * waitScale);
  const settle = () => interruptibleDelay(1, signal, undefined, 1000 * waitScale);
  const giveUp = async () => {
    await page.keyboard.press('Escape').catch(() => {});
    return false;
  };

  const pill = await find(SELECTORS.searchCompanyPill);
  if (!pill) return false;
  await pill.click({ timeout: 5000 }).catch(() => {});

  const input = await find(SELECTORS.searchCompanyInput);
  if (!input) return giveUp();
  await input.fill(companyName, { timeout: 5000 }).catch(() => {});
  await settle();

  const option = await findCompanyOption(page, companyName);
  if (!option) return giveUp();
  await option.click({ timeout: 5000 }).catch(() => {});

  const applyButton = await find(SELECTORS.searchApplyResults);
  if (!applyButton) return giveUp();
  await applyButton.click({ timeout: 5000 }).catch(() => {});
  await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
  await settle();
  return page.url().includes('currentCompany=');
}
