import fs from 'fs';
import { chromium } from 'playwright';
import { env } from '../config/env.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('browser');

let activeContext = null;
let activePage = null;

function isContextUsable(ctx) {
  if (!ctx) return false;
  try {
    return ctx.pages().length >= 0;
  } catch {
    return false;
  }
}

/**
 * Checks whether Playwright's expected Chromium binary is actually installed on disk.
 * Prevents opaque runtime crashes when Playwright is upgraded without reinstalling browsers.
 */
export function getBrowserStatus() {
  try {
    const executablePath = chromium.executablePath();
    return {
      ready: Boolean(executablePath && fs.existsSync(executablePath)),
      executablePath,
    };
  } catch {
    return { ready: false, executablePath: null };
  }
}

/**
 * Returns a visible page inside the singleton persistent Chromium context.
 * Headless mode is intentionally hardcoded to false (ADR-001).
 * @returns {Promise<{context: import('playwright').BrowserContext, page: import('playwright').Page}>}
 */
export async function getBrowserPage() {
  const status = getBrowserStatus();
  if (!status.ready) {
    log.error('Chromium binary missing', { executablePath: status.executablePath });
    const err = new Error(
      `Playwright Chromium executable not found (${status.executablePath || 'unknown path'}). Run "npm run ensure:browser" from the repo root to install it.`
    );
    err.status = 500;
    err.code = 'BROWSER_NOT_INSTALLED';
    throw err;
  }

  if (!isContextUsable(activeContext)) {
    fs.mkdirSync(env.userDataDir, { recursive: true });
    log.info('Launching persistent Chromium context', { userDataDir: env.userDataDir, executablePath: status.executablePath });

    activeContext = await chromium.launchPersistentContext(env.userDataDir, {
      headless: false,
      viewport: null,
      args: ['--start-maximized'],
    });

    activeContext.on('close', () => {
      log.debug('Chromium context closed event');
      activeContext = null;
      activePage = null;
    });
  }

  if (!activePage || activePage.isClosed()) {
    const existingPages = activeContext.pages().filter((p) => !p.isClosed());
    activePage = existingPages[0] || (await activeContext.newPage());
  }

  return { context: activeContext, page: activePage };
}

export function isBrowserOpen() {
  return isContextUsable(activeContext);
}

/**
 * Closes the persistent browser context cleanly so Chromium releases SingletonLock.
 */
export async function closeBrowser() {
  const ctx = activeContext;
  activeContext = null;
  activePage = null;
  if (ctx) {
    try {
      await ctx.close();
      log.info('Closed persistent Chromium context');
    } catch (err) {
      log.debug('Browser close ignored (already closed)', { error: err?.message });
    }
  }
}
