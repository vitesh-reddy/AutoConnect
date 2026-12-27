import mongoose from 'mongoose';
import { createApp } from './app.js';
import { closeBrowser, getBrowserStatus } from './automation/browser.js';
import { connectDb, disconnectDb } from './config/db.js';
import { env } from './config/env.js';
import { closeInterruptedRuns, STALE_RUN_MS } from './services/interruptedRuns.js';
import { jobManager } from './services/jobManager.js';
import { handleShutdown } from './services/shutdown.js';
import { createLogger } from './utils/logger.js';

const log = createLogger('server');

let server = null;

function closeServer() {
  return new Promise((resolve) => {
    if (!server) return resolve();
    server.close(resolve);
    server.closeAllConnections();
  });
}

/**
 * Runs once the database is first reachable, then again when a run that crashed just before this start is old
 * enough to be told apart from one still going on another device.
 */
function scheduleRunCleanUp() {
  const bootedAt = new Date();
  mongoose.connection.once('connected', () => {
    const cleanUp = () =>
      closeInterruptedRuns(bootedAt).catch((err) => log.error('Could not close interrupted runs', { error: err }));
    cleanUp();
    setTimeout(cleanUp, STALE_RUN_MS).unref();
  });
}

function reportBrowser() {
  const { ready, executablePath } = getBrowserStatus();
  log.info('Server booting', { host: env.host, port: env.port, browserReady: ready, logFile: env.logFile });
  if (ready) {
    console.log(`✅ Playwright Chromium ready: ${executablePath}`);
  } else {
    console.warn(
      `⚠️ Playwright Chromium is NOT installed (${executablePath}). ` +
        'Run "npm run ensure:browser" from the repo root before fetching.'
    );
  }
}

const app = createApp();
handleShutdown({ abortJob: () => jobManager.abortActiveJob(), closeBrowser, disconnectDb, closeServer });
scheduleRunCleanUp();
reportBrowser();
await connectDb();
server = app.listen(env.port, env.host, () => {
  log.info('Server listening', { url: `http://${env.host}:${env.port}` });
  console.log(`Server listening on http://${env.host}:${env.port}`);
  console.log(`Debug log file: ${env.logFile}`);
});
