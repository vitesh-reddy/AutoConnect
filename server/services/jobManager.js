import crypto from 'crypto';
import { createAbortError } from '../automation/delay.js';
import { httpError } from '../utils/httpError.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('job');

const MAX_REPLAY_EVENTS = 250;
const HEARTBEAT_MS = 15000;
const RETAIN_FINISHED_JOBS_MS = 10 * 60 * 1000;

export const jobConflict = () =>
  httpError(409, 'JOB_CONFLICT', 'Another run is still going. Wait for it to finish, or stop it, then try again.');

/**
 * A client that reconnects needs only the latest countdown, sync count and state of each person. Without this, the
 * countdown (one event per second) would push earlier results out of the buffer.
 */
function isSupersededBy(entry, event, data) {
  if (entry.event !== event) return false;
  if (event === 'delay_tick' || event === 'sync_progress') return true;
  return event === 'send_progress' && entry.data?.index === data?.index;
}

function formatSseEvent(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function broadcast(job, chunk) {
  for (const res of job.subscribers) {
    try {
      res.write(chunk);
    } catch {
      job.subscribers.delete(res);
    }
  }
}

function emitEvent(job, event, data) {
  if (event === 'job_done') {
    const { status, summary, message } = data;
    log.info('Job finished', { jobId: job.jobId, type: job.type, status, summary, message });
  }
  const superseded = job.events.findIndex((entry) => isSupersededBy(entry, event, data));
  if (superseded !== -1) job.events.splice(superseded, 1);
  job.events.push({ event, data });
  if (job.events.length > MAX_REPLAY_EVENTS) job.events.shift();
  broadcast(job, formatSseEvent(event, data));
}

/** Waits until the user has dealt with a login or a security check and pressed Resume, or stops the run. */
async function pauseForUser(job, { reason, message }) {
  const { jobId, type, abortController } = job;
  const { signal } = abortController;
  if (signal.aborted) throw createAbortError();
  job.state = 'paused_for_attention';
  log.warn('Job paused for manual attention', { jobId, type, reason, message });
  emitEvent(job, 'needs_attention', { reason, message });

  let onAbort;
  try {
    await new Promise((resolve, reject) => {
      job.resume = resolve;
      onAbort = () => reject(createAbortError());
      signal.addEventListener('abort', onAbort, { once: true });
    });
    job.state = 'running';
    log.info('Job resumed', { jobId, type });
    emitEvent(job, 'resumed', { message: 'Resuming automation...' });
  } finally {
    signal.removeEventListener('abort', onAbort);
    job.resume = null;
  }
}

/** Runs one job at a time and passes its events to every open page. */
export class JobManager {
  constructor() {
    this.activeJob = null;
    this.jobs = new Map();
  }

  getActiveJobSummary() {
    if (!this.activeJob) return null;
    const { jobId, type, state } = this.activeJob;
    return { jobId, type, state };
  }

  startJob({ type, runner }) {
    if (this.activeJob) throw jobConflict();

    const job = {
      jobId: `job_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      type,
      state: 'running',
      abortController: new AbortController(),
      resume: null,
      subscribers: new Set(),
      events: [],
      heartbeat: null,
      completion: null,
    };
    job.heartbeat = setInterval(() => broadcast(job, ': ping\n\n'), HEARTBEAT_MS).unref();
    this.activeJob = job;
    this.jobs.set(job.jobId, job);
    log.info('Job started', { jobId: job.jobId, type });
    job.completion = this.runJob(job, runner);
    return { jobId: job.jobId };
  }

  async runJob(job, runner) {
    const { jobId, type, abortController } = job;
    const { signal } = abortController;
    try {
      await runner({
        jobId,
        signal,
        emit: (event, data) => emitEvent(job, event, data),
        requestManualAttention: (issue) => pauseForUser(job, issue),
      });
    } catch (err) {
      const isAbort = err.name === 'AbortError' || signal.aborted;
      if (isAbort) log.info('Job aborted', { jobId, type });
      else log.error('Job runner failed', { jobId, type, error: err });
      emitEvent(job, 'job_done', {
        type,
        status: isAbort ? 'aborted' : 'failed',
        ...(!isAbort && err.code && { code: err.code }),
        summary: {},
        message: isAbort ? 'Run stopped by user.' : err.message || 'Automation failed.',
      });
    } finally {
      clearInterval(job.heartbeat);
      job.state = 'idle';
      if (this.activeJob === job) this.activeJob = null;
      // A page that connects late can still ask for the result.
      setTimeout(() => this.jobs.delete(jobId), RETAIN_FINISHED_JOBS_MS).unref();
    }
  }

  findJob(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) throw httpError(404, 'JOB_NOT_FOUND', 'Job not found.');
    return job;
  }

  resumeJob(jobId) {
    const job = this.findJob(jobId);
    if (job.state !== 'paused_for_attention' || !job.resume) {
      throw httpError(409, 'JOB_NOT_PAUSED', 'Job is not paused for manual attention.');
    }
    job.resume();
    return { ok: true };
  }

  abortJob(jobId) {
    const job = this.findJob(jobId);
    if (job.state === 'idle') return { ok: true, status: 'idle' };
    job.state = 'aborting';
    log.info('Job abort requested', { jobId, type: job.type });
    job.abortController.abort();
    return { ok: true, status: 'aborting' };
  }

  async abortActiveJob() {
    const job = this.activeJob;
    if (!job) return;
    job.state = 'aborting';
    job.abortController.abort();
    await job.completion;
  }

  subscribe(jobId, req, res) {
    const job = this.jobs.get(jobId);
    if (!job) return res.status(404).json({ error: 'Job not found.', code: 'JOB_NOT_FOUND' });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    for (const { event, data } of job.events) res.write(formatSseEvent(event, data));
    job.subscribers.add(res);
    req.on('close', () => job.subscribers.delete(res));
  }
}

export const jobManager = new JobManager();
