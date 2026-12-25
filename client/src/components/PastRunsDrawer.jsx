import { useEffect } from 'react';

const RUN_STATUS_CLASS = {
  completed: 'text-ok',
  running: 'text-live',
  aborted: 'text-quiet',
  failed: 'text-danger',
  rate_limited: 'text-warn',
};

function formatDate(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatRunQuery(params = {}) {
  if (params.queryPreview) return params.queryPreview;
  return [params.company, params.location, params.role].filter(Boolean).join(` ${params.mode || 'AND'} `) || '—';
}

export default function PastRunsDrawer({ isOpen, runs, loading, error, onClose }) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/35"
      role="dialog"
      aria-modal="true"
      aria-label="Past runs"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-lg flex-col border-l border-line bg-surface"
        style={{ boxShadow: 'var(--shadow-float)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <div>
            <h2 className="text-[16px] font-bold tracking-tight text-ink">Past runs</h2>
            <p className="text-[12.5px] text-faint">Audit log of recent send batches</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close past runs"
            className="h-8 cursor-pointer rounded-control border border-line bg-surface px-3 text-[12.5px] font-medium text-quiet hover:text-ink"
          >
            Close
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4">
          {loading && <p className="py-10 text-center text-[13px] text-faint">Loading runs…</p>}
          {error && (
            <p className="rounded-control bg-[var(--danger-soft)] px-4 py-3 text-[13px] text-danger">
              {error}
            </p>
          )}
          {!loading && !error && runs.length === 0 && (
            <p className="py-10 text-center text-[13px] text-faint">No send runs recorded yet.</p>
          )}
          {!loading && runs.length > 0 && (
            <ul className="divide-y divide-line">
              {runs.map((run) => (
                <li key={run._id} className="py-4 first:pt-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="num text-[12px] text-faint">{formatDate(run.startedAt)}</span>
                    <span
                      className={`text-[12px] font-semibold capitalize ${
                        RUN_STATUS_CLASS[run.status] || 'text-quiet'
                      }`}
                    >
                      {String(run.status || '').replace('_', ' ')}
                    </span>
                  </div>
                  <p className="mt-1.5 font-mono text-[12px] text-ink">
                    {formatRunQuery(run.searchParams)}
                  </p>
                  <p className="num mt-1.5 text-[12.5px] text-quiet">
                    {run.sentCount ?? 0} sent of {run.targetCount ?? 0}
                    {' · '}
                    {run.laterCount ?? 0} later
                    {' · '}
                    {run.skippedCount ?? 0} skipped
                    {' · '}
                    {run.failedCount ?? 0} failed
                  </p>
                  {run.abortReason && (
                    <p className="mt-1.5 text-[12px] text-danger">{run.abortReason}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
