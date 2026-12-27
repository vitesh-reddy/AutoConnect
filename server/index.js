import express from 'express';
import fs from 'fs';
import mongoose from 'mongoose';
import path from 'path';
import { fileURLToPath } from 'url';
import { env, REPO_ROOT } from './config/env.js';
import { connectDb, disconnectDb } from './config/db.js';
import { createHealthRouter } from './routes/health.js';
import { createSettingsRouter } from './routes/settings.js';
import { createAutomationRouter } from './routes/automation.js';
import { createConnectionsRouter } from './routes/connections.js';
import { createProfilesRouter } from './routes/profiles.js';
import { createRunsRouter } from './routes/runs.js';
import { closeInterruptedRuns, STALE_RUN_MS } from './services/interruptedRuns.js';
import { jobManager } from './services/jobManager.js';
import { requestGuard } from './services/requestGuard.js';
import { handleShutdown } from './services/shutdown.js';
import { closeBrowser, getBrowserStatus } from './automation/browser.js';
import { createLogger } from './utils/logger.js';

const log = createLogger('server');

const DEFAULT_CLIENT_DIST = path.join(REPO_ROOT, 'client', 'dist');

export function createApp({ clientDist = DEFAULT_CLIENT_DIST, jobs = jobManager, automation } = {}) {
  const app = express();

  app.use(requestGuard);
  app.use(express.json({ limit: '2mb' }));

  app.use(
    '/api/health',
    createHealthRouter({
      getActiveJob: () => jobs.getActiveJobSummary(),
      browserStatus: automation?.getBrowserStatus,
    })
  );
  app.use('/api/settings', createSettingsRouter());
  app.use('/api/automation', createAutomationRouter({ jobs, automation }));
  app.use('/api/profiles', createProfilesRouter());
  app.use('/api/connections', createConnectionsRouter());
  app.use('/api/runs', createRunsRouter());

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.', code: 'NOT_FOUND' });
  });

  // Serve built React app from client/dist for single-host `npm start`.
  const clientDistDir = path.resolve(clientDist);
  const clientIndexPath = path.join(clientDistDir, 'index.html');
  if (fs.existsSync(clientIndexPath)) {
    app.use(express.static(clientDistDir));
    app.get('*', (_req, res) => {
      res.sendFile(clientIndexPath);
    });
  } else {
    app.use((_req, res) => {
      res.status(404).json({
        error: 'Frontend build not found. Run `npm run build:client` or use `npm run dev` inside client/.',
        code: 'CLIENT_NOT_BUILT',
      });
    });
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    const status = err.status || (err.name === 'ValidationError' ? 400 : 500);
    const code = err.code || (err.type === 'entity.parse.failed' ? 'INVALID_JSON' : 'INTERNAL_ERROR');
    const meta = {
      method: req.method,
      url: req.originalUrl,
      status,
      code,
      error: status >= 500 ? err : err.message,
    };
    if (status >= 500) log.error('Unhandled request error', meta);
    else log.warn('Request rejected', meta);
    res.status(status).json({
      error: err.message || 'Internal server error.',
      code,
    });
  });

  return app;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const app = createApp();
  let server = null;

  handleShutdown({
    abortJob: () => jobManager.abortActiveJob(),
    closeBrowser,
    disconnectDb,
    closeServer: () =>
      new Promise((resolve) => {
        if (!server) return resolve();
        server.close(resolve);
        server.closeAllConnections();
      }),
  });

  // Runs once the database is first reachable, then again when a run that crashed just before this
  // start is old enough to be told apart from one still going on another device.
  const bootedAt = new Date();
  mongoose.connection.once('connected', () => {
    const cleanUp = () =>
      closeInterruptedRuns(bootedAt).catch((err) => log.error('Could not close interrupted runs', { error: err }));
    cleanUp();
    setTimeout(cleanUp, STALE_RUN_MS).unref();
  });

  (async () => {
    const browserStatus = getBrowserStatus();
    log.info('Server booting', {
      host: env.host,
      port: env.port,
      browserReady: browserStatus.ready,
      logFile: env.logFile,
    });
    if (browserStatus.ready) {
      console.log(`✅ Playwright Chromium ready: ${browserStatus.executablePath}`);
    } else {
      console.warn(
        `⚠️ Playwright Chromium is NOT installed (${browserStatus.executablePath}). ` +
          'Run "npm run ensure:browser" from the repo root before fetching.'
      );
    }
    await connectDb();
    server = app.listen(env.port, env.host, () => {
      log.info('Server listening', { url: `http://${env.host}:${env.port}` });
      console.log(`Server listening on http://${env.host}:${env.port}`);
      console.log(`Debug log file: ${env.logFile}`);
    });
  })();
}
