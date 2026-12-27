import { readJson, toActiveQuery } from './stagedQueue.js';

export const EMPTY_JOB_VIEW = {
  fetchProgress: null,
  sendProgress: null,
  sendLog: [],
  delayTick: null,
  syncProgress: null,
  lastSyncResult: null,
  needsAttention: null,
  lastJobDone: null,
};

// The server replays its whole event buffer on every (re)connect, so handling an event twice must be harmless.
export function reduceJobEvent(view, eventName, payload) {
  switch (eventName) {
    case 'fetch_progress':
      return { ...view, fetchProgress: payload };
    case 'send_progress':
      if (payload.state === 'visiting') return { ...view, sendProgress: payload };
      return {
        ...view,
        sendProgress: payload,
        delayTick: null,
        sendLog: [payload, ...view.sendLog.filter((item) => item.profileUrl !== payload.profileUrl)],
      };
    case 'delay_tick':
      return { ...view, delayTick: payload };
    case 'sync_progress':
      return { ...view, syncProgress: payload };
    case 'sync_result':
      return { ...view, lastSyncResult: payload };
    case 'needs_attention':
      return { ...view, needsAttention: payload };
    case 'resumed':
      return { ...view, needsAttention: null };
    case 'job_done':
      return { ...view, needsAttention: null, delayTick: null, lastJobDone: payload };
    default:
      return view;
  }
}

/** The page that shows a run of this type in full. */
export function jobPage(type) {
  return type === 'sync' ? { path: '/connections', name: 'Connections' } : { path: '/activity', name: 'Activity' };
}

/** One line on what the active run is doing, for the bar shown on every other page. */
export function liveJobLabel(job, { fetchProgress, sendProgress, syncProgress, needsAttention }) {
  if (needsAttention) return 'Action needed in Chrome — paused';
  switch (job?.type) {
    case 'fetch':
      return `Fetching profiles (${fetchProgress?.collected ?? 0}/${fetchProgress?.target ?? '?'})`;
    case 'send':
      return sendProgress?.name
        ? `Visiting ${sendProgress.name} (${sendProgress.index}/${sendProgress.total})`
        : 'Starting invite batch';
    case 'sync': {
      if (!syncProgress) return 'Starting connections sync';
      const { stage, settled, total } = syncProgress;
      const page = stage === 'connections' ? 'Connections' : 'Sent invitations';
      return `Reading ${page} (${settled} of ${total} ${total === 1 ? 'person' : 'people'} checked)`;
    }
    default:
      return '';
  }
}

/** False for an invite this tab already logged, which a reconnect replays. */
export function isNewInvite(view, payload) {
  return (
    payload.state === 'sent' &&
    !view.sendLog.some((item) => item.profileUrl === payload.profileUrl && item.state === 'sent')
  );
}

/**
 * What a reloaded tab needs to finish handling a run it started. The server can't supply it: it replays job
 * events only (not the search, or which rows came from Review), and a restart loses even those.
 */
export function createJobRecord({
  jobId,
  type,
  label = '',
  search = null,
  fromReview = false,
  batch = [],
  savedUrls = [],
  alreadySentCount = 0,
  startedAt = Date.now(),
}) {
  return {
    jobId,
    type,
    label,
    startedAt,
    search,
    fromReview,
    batch: batch.map(({ profileUrl, name, avatarUrl }) => ({ profileUrl, name, avatarUrl })),
    savedUrls,
    alreadySentCount,
    log: [],
  };
}

export function parseJobRecord(raw) {
  const saved = readJson(raw);
  if (!saved || typeof saved.jobId !== 'string' || !['fetch', 'send', 'sync'].includes(saved.type)) return null;
  const listOf = (value, isValid) => (Array.isArray(value) ? value.filter(isValid) : []);
  const hasUrl = (p) => typeof p?.profileUrl === 'string';
  return {
    ...createJobRecord({
      jobId: saved.jobId,
      type: saved.type,
      label: typeof saved.label === 'string' ? saved.label : '',
      search: toActiveQuery(saved.search),
      fromReview: saved.fromReview === true,
      batch: listOf(saved.batch, hasUrl),
      savedUrls: listOf(saved.savedUrls, (url) => typeof url === 'string'),
      alreadySentCount: Number.isInteger(saved.alreadySentCount) ? saved.alreadySentCount : 0,
      startedAt: Number.isFinite(saved.startedAt) ? saved.startedAt : 0, // Unknown: any stored result counts as newer.
    }),
    log: listOf(saved.log, hasUrl),
  };
}

const ON_LINKEDIN = ['sent', 'already_pending', 'already_connected'];

/** Rows that must leave Review when a send ends early: settled on LinkedIn, or saved as Later/Skipped. */
export function handledUrls(record) {
  const settled = record.log.filter((item) => ON_LINKEDIN.includes(item.state)).map((item) => item.profileUrl);
  return new Set(record.fromReview ? [...settled, ...record.savedUrls] : settled);
}

/** Stand-in for `job_done` when the server no longer knows the job, e.g. after a restart. */
export function lostJobResult(record) {
  if (record.type === 'fetch') {
    return {
      type: 'fetch',
      status: 'failed',
      summary: {},
      message: 'Lost contact with this search before its results arrived. Nothing was added to Review; run it again.',
    };
  }
  if (record.type === 'sync') {
    return {
      type: 'sync',
      status: 'failed',
      summary: {},
      message:
        'Lost contact with this sync. What it found is saved. ' +
        'If Connections shows no newer result, sync again.',
    };
  }
  const total = record.batch.length - record.alreadySentCount;
  return {
    type: 'send',
    status: 'failed',
    summary: {},
    message:
      `Lost contact with this run after ${record.log.length} of ${total || '?'} profiles. ` +
      'Check History before sending to the rest.',
  };
}

/** Adds what the server's result can't say: who it left out of a send, and results this tab did not take. */
export function withTabNotes(result, { alreadySentCount = 0, keptQueue = false }) {
  const notes = [];
  if (alreadySentCount > 0) {
    const people = alreadySentCount === 1 ? '1 person you selected was' : `${alreadySentCount} people you selected were`;
    notes.push(`${people} already invited or connected, so they were left out.`);
  }
  if (keptQueue) {
    notes.push('This tab kept its own Review queue. The new results are in the tab that started the search.');
  }
  if (notes.length === 0) return result;
  const message = (result.message || '').replace(/[^.!?]$/, '$&.');
  return { ...result, message: [message, ...notes].filter(Boolean).join(' ') };
}
