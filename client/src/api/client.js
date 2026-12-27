async function request(url, options = {}) {
  const res = await fetch(url, {
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
    ...options,
  }).catch(() => {
    throw new Error('The app did not answer. Check that it is running, then try again.');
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
  startSync: () => request('/api/automation/sync', { method: 'POST' }),
  resumeJob: (jobId) =>
    request(`/api/automation/resume/${encodeURIComponent(jobId)}`, { method: 'POST' }),
  abortJob: (jobId) =>
    request(`/api/automation/abort/${encodeURIComponent(jobId)}`, { method: 'POST' }),
  saveDecisions: (payload) =>
    request('/api/profiles/save-decisions', { method: 'POST', body: JSON.stringify(payload) }),
  listConnections: ({ state = 'all', q = '', page = 1, limit = 25 } = {}) => {
    const params = new URLSearchParams({ state, page: String(page), limit: String(limit) });
    if (q.trim()) params.set('q', q.trim());
    return request(`/api/connections?${params.toString()}`);
  },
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
