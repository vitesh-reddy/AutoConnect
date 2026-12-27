const SSE_EVENTS = [
  'fetch_progress',
  'fetch_complete',
  'send_progress',
  'delay_tick',
  'sync_progress',
  'sync_result',
  'needs_attention',
  'resumed',
  'job_done',
];
const EVENT_SOURCE_CLOSED = 2;

/**
 * Follows a job until `job_done`, or until the server confirms it no longer knows the job (`onLost`).
 * EventSource gives up for good on any HTTP error, so the server's health decides what happens next.
 */
export function subscribeToJob(jobId, handlers = {}, { getHealth, retryMs = 1500 }) {
  let closed = false;
  let source = null;
  let timer = null;
  let triedFinishedStream = false;

  const stop = () => {
    closed = true;
    clearTimeout(timer);
    source?.close();
  };

  const connect = () => {
    source?.close();
    const current = new EventSource(`/api/automation/stream/${encodeURIComponent(jobId)}`);
    source = current;
    current.onopen = () => {
      triedFinishedStream = false;
      clearTimeout(timer);
      handlers.onReconnectChange?.(false);
    };
    current.onerror = () => {
      if (closed || source !== current) return;
      handlers.onReconnectChange?.(true);
      clearTimeout(timer);
      timer = setTimeout(recover, retryMs);
    };
    for (const eventName of SSE_EVENTS) {
      current.addEventListener(eventName, (evt) => {
        if (closed || source !== current) return;
        let payload;
        try {
          payload = JSON.parse(evt.data);
        } catch {
          return; // Ignore malformed event chunks.
        }
        if (eventName === 'job_done') stop();
        handlers[eventName]?.(payload);
      });
    }
  };

  const recover = async () => {
    let health = null;
    try {
      health = await getHealth();
    } catch {
      // Server still unreachable.
    }
    if (closed || source.readyState === 1) return;
    if (!health) {
      timer = setTimeout(recover, retryMs);
      return;
    }
    if (health.activeJob?.jobId === jobId) {
      if (source.readyState === EVENT_SOURCE_CLOSED) connect();
      else timer = setTimeout(recover, retryMs);
      return;
    }
    // A finished job stays readable for a while, so ask for its result once before giving up on it.
    if (!triedFinishedStream) {
      triedFinishedStream = true;
      connect();
      return;
    }
    stop();
    handlers.onLost?.();
  };

  connect();
  return stop;
}
