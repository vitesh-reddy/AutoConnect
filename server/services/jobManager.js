import crypto from 'crypto';
import { createAbortError } from '../automation/delay.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('job');

const MAX_REPLAY_EVENTS = 250;
const HEARTBEAT_MS = 15000;
const RETAIN_FINISHED_JOBS_MS = 10 * 60 * 1000;

export function createJobConflict() {
  const err = new Error('Another run is still going. Wait for it to finish, or stop it, then try again.');
  err.status = 409;
  err.code = 'JOB_CONFLICT';
  return err;
}

/**
 * Only the latest countdown tick, the latest sync count and the latest state per profile matter to a
 * client that reconnects. Without this, ticks (one per second) push earlier results out of the replay buffer.
 */
function isSupersededBy(entry, event, data) {
  if (entry.event !== event) return false;
  if (event === 'delay_tick' || event === 'sync_progress') return true;
  return event === 'send_progress' && entry.data?.index === data?.index;
}

function formatSseEvent(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export class JobManager {
  constructor() {
    this.activeJob = null;
    this.jobs = new Map();
  }

  getActiveJobSummary() {
    if (!this.activeJob) return null;
    return {
      jobId: this.activeJob.jobId,
      type: this.activeJob.type,
      state: this.activeJob.state,
    };
  }

  startJob({ type, runner }) {
    if (this.activeJob) {
      throw createJobConflict();
    }

    const jobId = `job_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const abortController = new AbortController();

    const job = {
      jobId,
      type,
      state: 'running',
      abortController,
      resumeDeferred: null,
      subscribers: new Set(),
      events: [],
      heartbeatTimer: null,
      completionPromise: null,
    };

    const emit = (event, data) => {
      if (event === 'job_done') {
        log.info('Job finished', { jobId, type, status: data?.status, summary: data?.summary, message: data?.message });
      }
      const superseded = job.events.findIndex((entry) => isSupersededBy(entry, event, data));
      if (superseded !== -1) job.events.splice(superseded, 1);
      job.events.push({ event, data, ts: Date.now() });
      if (job.events.length > MAX_REPLAY_EVENTS) {
        job.events.shift();
      }
      const chunk = formatSseEvent(event, data);
      for (const res of job.subscribers) {
        try {
          res.write(chunk);
        } catch {
          job.subscribers.delete(res);
        }
      }
    };

    const requestManualAttention = async ({ reason, message }) => {
      if (abortController.signal.aborted) throw createAbortError();
      job.state = 'paused_for_attention';
      log.warn('Job paused for manual attention', { jobId, type, reason, message });
      emit('needs_attention', { reason, message });

      let resolveResume;
      const resumePromise = new Promise((resolve) => {
        resolveResume = resolve;
      });
      job.resumeDeferred = { resolve: resolveResume };

      let onAbort;
      const abortPromise = new Promise((_resolve, reject) => {
        onAbort = () => reject(createAbortError());
        abortController.signal.addEventListener('abort', onAbort, { once: true });
      });

      try {
        await Promise.race([resumePromise, abortPromise]);
        job.state = 'running';
        log.info('Job resumed', { jobId, type });
        emit('resumed', { message: 'Resuming automation...' });
      } finally {
        abortController.signal.removeEventListener('abort', onAbort);
        job.resumeDeferred = null;
      }
    };

    job.heartbeatTimer = setInterval(() => {
      for (const res of job.subscribers) {
        try {
          res.write(': ping\n\n');
        } catch {
          job.subscribers.delete(res);
        }
      }
    }, HEARTBEAT_MS);
    if (job.heartbeatTimer.unref) job.heartbeatTimer.unref();

    this.activeJob = job;
    this.jobs.set(jobId, job);
    log.info('Job started', { jobId, type });

    job.completionPromise = (async () => {
      try {
        await runner({
          jobId,
          signal: abortController.signal,
          emit,
          requestManualAttention,
        });
      } catch (err) {
        const isAbort = err.name === 'AbortError' || abortController.signal.aborted;
        if (isAbort) log.info('Job aborted', { jobId, type });
        else log.error('Job runner failed', { jobId, type, error: err });
        emit('job_done', {
          type,
          status: isAbort ? 'aborted' : 'failed',
          ...(!isAbort && err.code && { code: err.code }),
          summary: {},
          message: isAbort ? 'Run stopped by user.' : err.message || 'Automation failed.',
        });
      } finally {
        clearInterval(job.heartbeatTimer);
        job.heartbeatTimer = null;
        job.state = 'idle';
        if (this.activeJob?.jobId === jobId) {
          this.activeJob = null;
        }
        // Keep finished job replay buffer briefly so late SSE clients still receive job_done.
        const cleanupTimer = setTimeout(() => {
          this.jobs.delete(jobId);
        }, RETAIN_FINISHED_JOBS_MS);
        if (cleanupTimer.unref) cleanupTimer.unref();
      }
    })();

    return { jobId };
  }

  resumeJob(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) {
      const err = new Error('Job not found.');
      err.status = 404;
      err.code = 'JOB_NOT_FOUND';
      throw err;
    }
    if (job.state !== 'paused_for_attention' || !job.resumeDeferred) {
      const err = new Error('Job is not paused for manual attention.');
      err.status = 409;
      err.code = 'JOB_NOT_PAUSED';
      throw err;
    }
    job.resumeDeferred.resolve();
    return { ok: true };
  }

  abortJob(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) {
      const err = new Error('Job not found.');
      err.status = 404;
      err.code = 'JOB_NOT_FOUND';
      throw err;
    }
    if (job.state === 'idle') {
      return { ok: true, status: 'idle' };
    }
    job.state = 'aborting';
    log.info('Job abort requested', { jobId, type: job.type });
    job.abortController.abort();
    return { ok: true, status: 'aborting' };
  }

  async abortActiveJob() {
    if (!this.activeJob) return;
    const job = this.activeJob;
    job.state = 'aborting';
    job.abortController.abort();
    if (job.completionPromise) {
      await job.completionPromise;
    }
  }

  subscribe(jobId, req, res) {
    const job = this.jobs.get(jobId);
    if (!job) {
      return res.status(404).json({ error: 'Job not found.', code: 'JOB_NOT_FOUND' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (res.flushHeaders) res.flushHeaders();

    for (const { event, data } of job.events) {
      res.write(formatSseEvent(event, data));
    }

    job.subscribers.add(res);
    req.on('close', () => {
      job.subscribers.delete(res);
    });
  }
}

export const jobManager = new JobManager();
