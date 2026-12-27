import fs from 'fs';
import { chromium } from 'playwright';
import { env } from '../config/env.js';
import { createLogger } from '../utils/logger.js';
import { isBrowserClosedError } from './selectors.js';

const log = createLogger('browser');

let activeContext = null;
let activePage = null;

// Opening and closing run one at a time: Chromium locks its profile folder, so an overlapping
// launch fails, and a close during a launch would leave that browser running.
let queue = Promise.resolve();
function oneAtATime(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}

function forgetContext(context) {
  if (activeContext !== context) return;
  activeContext = null;
  activePage = null;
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
export function getBrowserPage() {
  return oneAtATime(openPage);
}

async function openPage() {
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

  if (activePage && !activePage.isClosed()) return { context: activeContext, page: activePage };

  if (activeContext) {
    try {
      return await firstOpenPage();
    } catch (err) {
      // The user closed the window and its close event has not arrived yet.
      if (!isBrowserClosedError(err)) throw err;
      forgetContext(activeContext);
    }
  }

  fs.mkdirSync(env.userDataDir, { recursive: true });
  log.info('Launching persistent Chromium context', {
    userDataDir: env.userDataDir,
    executablePath: status.executablePath,
  });

  let context;
  try {
    context = await chromium.launchPersistentContext(env.userDataDir, {
      headless: false,
      viewport: null,
      args: ['--start-maximized'],
      // Playwright's own Ctrl+C handler exits the process before the ordered shutdown
      // (services/shutdown.js) has finished. That shutdown closes this browser.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
    activeContext = context;
    context.on('close', () => {
      log.debug('Chromium context closed event');
      forgetContext(context);
    });
    return await firstOpenPage();
  } catch (err) {
    log.error('Could not open Chromium', { userDataDir: env.userDataDir, error: err });
    if (context) {
      forgetContext(context);
      // A half-open browser would keep the profile folder locked and fail the next launch too.
      await context.close().catch(() => {});
    }
    throw launchFailedError();
  }
}

/** Playwright's own launch error is pages of command-line flags, so the user gets this instead. */
function launchFailedError() {
  const err = new Error(
    'Chrome closed while it was opening. Please try again. If it keeps happening, the saved browser profile may be damaged: rename the "playwright-profile" folder and log in to LinkedIn again.'
  );
  err.status = 500;
  err.code = 'BROWSER_LAUNCH_FAILED';
  return err;
}

async function firstOpenPage() {
  const context = activeContext;
  const existingPages = context.pages().filter((p) => !p.isClosed());
  activePage = existingPages[0] || (await context.newPage());
  return { context, page: activePage };
}

/**
 * Closes the persistent browser context cleanly so Chromium releases SingletonLock.
 */
export function closeBrowser() {
  return oneAtATime(async () => {
    const ctx = activeContext;
    if (!ctx) return;
    forgetContext(ctx);
    try {
      await ctx.close();
      log.info('Closed persistent Chromium context');
    } catch (err) {
      log.debug('Browser close ignored (already closed)', { error: err?.message });
    }
  });
}
