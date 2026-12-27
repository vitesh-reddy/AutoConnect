import express from 'express';
import fs from 'fs';
import path from 'path';
import { REPO_ROOT } from './config/env.js';
import { errorHandler } from './middleware/errorHandler.js';
import { requestGuard } from './middleware/requestGuard.js';
import { createAutomationRouter } from './routes/automation.js';
import { createConnectionsRouter } from './routes/connections.js';
import { createHealthRouter } from './routes/health.js';
import { createProfilesRouter } from './routes/profiles.js';
import { createRunsRouter } from './routes/runs.js';
import { createSettingsRouter } from './routes/settings.js';
import { jobManager } from './services/jobManager.js';
import { httpError } from './utils/httpError.js';

const DEFAULT_CLIENT_DIST = path.join(REPO_ROOT, 'client', 'dist');

/** The API and the built client. Tests pass their own `jobs` and `automation`, so no browser opens. */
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

  app.use('/api', () => {
    throw httpError(404, 'NOT_FOUND', 'API endpoint not found.');
  });

  const clientDistDir = path.resolve(clientDist);
  const clientIndexPath = path.join(clientDistDir, 'index.html');
  if (fs.existsSync(clientIndexPath)) {
    app.use(express.static(clientDistDir));
    app.get('*', (_req, res) => {
      res.sendFile(clientIndexPath);
    });
  } else {
    app.use(() => {
      throw httpError(
        404,
        'CLIENT_NOT_BUILT',
        'Frontend build not found. Run `npm run build:client` or use `npm run dev` inside client/.'
      );
    });
  }

  app.use(errorHandler);

  return app;
}
