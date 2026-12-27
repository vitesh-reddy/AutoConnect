import { Run } from '../models/Run.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('runs');

/** Other devices share this database, so a run counts as dead only after this long without an update. */
export const STALE_RUN_MS = 15 * 60 * 1000;

/** Closes runs that a crash or power cut left as "running". Their counts are right, because each result was saved. */
export async function closeInterruptedRuns(startedBefore) {
  const { modifiedCount } = await Run.updateMany(
    {
      status: 'running',
      startedAt: { $lt: startedBefore },
      updatedAt: { $lt: new Date(Date.now() - STALE_RUN_MS) },
    },
    [
      {
        $set: {
          status: 'failed',
          abortReason: 'AutoConnect stopped before this run finished.',
          completedAt: '$updatedAt',
        },
      },
    ],
    { updatePipeline: true }
  );
  if (modifiedCount > 0) log.info('Closed interrupted runs', { count: modifiedCount });
  return modifiedCount;
}
