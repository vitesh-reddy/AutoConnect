/**
 * Real Chromium for selector and flow tests, with no route to the internet.
 *
 * Every request is intercepted: URLs registered in `pages` are answered with fixture HTML
 * (so `page.url()` really is a linkedin.com URL) and everything else is blocked. It launches
 * its own temporary headless browser; the app itself always runs headed (automation/browser.js).
 */
import './testEnv.js';
import { chromium } from 'playwright';

/**
 * @param {Record<string, string | ((url: URL) => string)>} pages Pathname → HTML (or a function
 *   returning HTML). Add or replace entries at any time. Unknown linkedin.com paths return 404.
 */
export async function launchFixtureBrowser(pages = {}) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const requests = [];

  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'www.linkedin.com') {
      await route.abort('blockedbyclient');
      return;
    }
    requests.push(url.href);
    const entry = pages[url.pathname] ?? pages[decodeURIComponent(url.pathname)];
    if (entry === undefined) {
      await route.fulfill({ status: 404, contentType: 'text/html', body: '<main>Not found</main>' });
      return;
    }
    const body = typeof entry === 'function' ? entry(url) : entry;
    await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
  });

  const page = await context.newPage();
  return { browser, context, page, pages, requests, close: () => browser.close() };
}
