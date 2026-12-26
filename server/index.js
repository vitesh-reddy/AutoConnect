import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { env, REPO_ROOT } from './config/env.js';
import { connectDb, disconnectDb } from './config/db.js';
import { createHealthRouter } from './routes/health.js';
import { createSettingsRouter } from './routes/settings.js';
import { createAutomationRouter } from './routes/automation.js';
import { createProfilesRouter } from './routes/profiles.js';
import { createRunsRouter } from './routes/runs.js';
import { jobManager } from './services/jobManager.js';
import { closeBrowser, getBrowserStatus } from './automation/browser.js';
import { createLogger } from './utils/logger.js';

const log = createLogger('server');

const ALLOWED_ORIGINS = new Set([
  'http://127.0.0.1:5173',
  'http://localhost:5173',
  `http://${env.host}:${env.port}`,
  `http://localhost:${env.port}`,
]);

export function createApp() {
  const app = express();

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || ALLOWED_ORIGINS.has(origin)) {
          return callback(null, true);
        }
        const err = new Error(`Origin not allowed by CORS: ${origin}`);
        err.status = 403;
        err.code = 'CORS_ORIGIN_DENIED';
        return callback(err);
      },
    })
  );
  app.use(express.json({ limit: '2mb' }));

  app.use('/api/health', createHealthRouter({ getActiveJob: () => jobManager.getActiveJobSummary() }));
  app.use('/api/settings', createSettingsRouter());
  app.use('/api/automation', createAutomationRouter());
  app.use('/api/profiles', createProfilesRouter());
  app.use('/api/runs', createRunsRouter());

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.', code: 'NOT_FOUND' });
  });

  // Serve built React app from client/dist for single-host `npm start`.
  const clientDistDir = path.join(REPO_ROOT, 'client', 'dist');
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
    const meta = {
      method: req.method,
      url: req.originalUrl,
      status,
      code: err.code || 'INTERNAL_ERROR',
      error: status >= 500 ? err : err.message,
    };
    if (status >= 500) log.error('Unhandled request error', meta);
    else log.warn('Request rejected', meta);
    res.status(status).json({
      error: err.message || 'Internal server error.',
      code: err.code || 'INTERNAL_ERROR',
    });
  });

  return app;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const app = createApp();
  let server = null;
  let shuttingDown = false;

  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info('Shutdown initiated', { signal });
    console.log(`\nReceived ${signal}. Shutting down cleanly...`);

    try {
      await Promise.race([
        jobManager.abortActiveJob(),
        new Promise((resolve) => setTimeout(resolve, 5000)),
      ]);
    } catch (err) {
      console.error(`Error aborting active job: ${err.message}`);
    }

    try {
      await closeBrowser();
    } catch (err) {
      console.error(`Error closing browser: ${err.message}`);
    }

    try {
      await disconnectDb();
    } catch (err) {
      console.error(`Error closing MongoDB connection: ${err.message}`);
    }

    if (server) {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 2000).unref();
    } else {
      process.exit(0);
    }
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    log.error('Unhandled promise rejection', { error: reason });
  });
  process.on('uncaughtException', (err) => {
    log.error('Uncaught exception', { error: err });
    console.error(`Uncaught exception: ${err.message}`);
    process.exit(1);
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
