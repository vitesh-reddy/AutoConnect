import { createLogger } from '../utils/logger.js';

const log = createLogger('shutdown');

function withTimeout(step, timeoutMs) {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
  });
  return Promise.race([step(), timeout]).finally(() => clearTimeout(timer));
}

/**
 * Closes everything in order on Ctrl+C, a closed terminal or a crash. No step may hold up the next one: a Chromium
 * that was not closed leaves its profile folder locked, and then the next launch fails.
 */
export function handleShutdown({
  proc = process,
  abortJob,
  closeBrowser,
  disconnectDb,
  closeServer,
  stepTimeoutMs = 5000,
}) {
  let shuttingDown = false;

  const shutdown = async (reason, exitCode) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info('Shutdown initiated', { reason });
    console.log(`\nReceived ${reason}. Shutting down cleanly...`);

    for (const [name, step] of [
      ['stopping the active job', abortJob],
      ['closing the browser', closeBrowser],
      ['closing the MongoDB connection', disconnectDb],
      ['closing the server', closeServer],
    ]) {
      try {
        await withTimeout(async () => step(), stepTimeoutMs);
      } catch (err) {
        log.error(`Shutdown problem while ${name}`, { error: err });
        console.error(`Problem while ${name}: ${err.message}`);
      }
    }
    proc.exit(exitCode);
  };

  // SIGHUP comes when the terminal window is closed.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    proc.on(signal, () => shutdown(signal, 0));
  }
  proc.on('unhandledRejection', (reason) => {
    log.error('Unhandled promise rejection', { error: reason });
  });
  proc.on('uncaughtException', (err) => {
    log.error('Uncaught exception', { error: err });
    console.error(`Uncaught exception: ${err.message}`);
    shutdown('uncaughtException', 1);
  });
}
