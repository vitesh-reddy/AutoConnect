async function request(url, options = {}) {
  const res = await fetch(url, {
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
    ...options,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

export const api = {
  getHealth: () => request('/api/health'),
  getDailyCount: () => request('/api/automation/daily-count'),
  getSettings: () => request('/api/settings'),
  updateSettings: (payload) =>
    request('/api/settings', { method: 'PUT', body: JSON.stringify(payload) }),
  startFetch: (payload) =>
    request('/api/automation/fetch', { method: 'POST', body: JSON.stringify(payload) }),
  startSend: (payload) =>
    request('/api/automation/send', { method: 'POST', body: JSON.stringify(payload) }),
  resumeJob: (jobId) =>
    request(`/api/automation/resume/${encodeURIComponent(jobId)}`, { method: 'POST' }),
  abortJob: (jobId) =>
    request(`/api/automation/abort/${encodeURIComponent(jobId)}`, { method: 'POST' }),
  saveDecisions: (payload) =>
    request('/api/profiles/save-decisions', { method: 'POST', body: JSON.stringify(payload) }),
  listProfiles: ({
    status = 'all',
    q = '',
    company = '',
    location = '',
    range = 'all',
    sort = 'newest',
    page = 1,
    limit = 25,
  } = {}) => {
    const params = new URLSearchParams({ status, page: String(page), limit: String(limit) });
    if (q.trim()) params.set('q', q.trim());
    if (company) params.set('company', company);
    if (location) params.set('location', location);
    if (range && range !== 'all') params.set('range', range);
    if (sort && sort !== 'newest') params.set('sort', sort);
    return request(`/api/profiles?${params.toString()}`);
  },
  updateProfile: (id, payload) =>
    request(`/api/profiles/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteProfile: (id) =>
    request(`/api/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  bulkUpdateProfiles: (payload) =>
    request('/api/profiles/bulk-update', { method: 'POST', body: JSON.stringify(payload) }),
  bulkDeleteProfiles: (ids) =>
    request('/api/profiles/bulk-delete', { method: 'POST', body: JSON.stringify({ ids }) }),
  listRuns: (limit = 20) => request(`/api/runs?limit=${encodeURIComponent(String(limit))}`),
};

const SSE_EVENTS = [
  'fetch_progress',
  'fetch_complete',
  'send_progress',
  'delay_tick',
  'needs_attention',
  'resumed',
  'job_done',
];

export function subscribeToJob(jobId, handlers = {}) {
  let closed = false;
  let source = null;

  const connect = () => {
    if (closed) return;
    source = new EventSource(`/api/automation/stream/${encodeURIComponent(jobId)}`);
    source.onopen = () => handlers.onReconnectChange?.(false);

    for (const eventName of SSE_EVENTS) {
      source.addEventListener(eventName, (evt) => {
        try {
          const payload = JSON.parse(evt.data);
          handlers[eventName]?.(payload);
          if (eventName === 'job_done') {
            closed = true;
            source?.close();
          }
        } catch {
          // Ignore malformed event chunks.
        }
      });
    }

    source.onerror = () => {
      if (closed) return;
      handlers.onReconnectChange?.(true);
    };
  };

  connect();
  return () => {
    closed = true;
    source?.close();
  };
}
