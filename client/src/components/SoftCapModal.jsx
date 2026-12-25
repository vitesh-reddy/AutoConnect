import { useEffect } from 'react';

export default function SoftCapModal({
  isOpen,
  sentLast24h,
  dailySoftLimit,
  selectedCount,
  onCancel,
  onProceed,
}) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  const projected = sentLast24h + selectedCount;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="soft-cap-title"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-md rounded-panel border border-edge bg-surface p-6"
        style={{ boxShadow: 'var(--shadow-float)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="soft-cap-title" className="text-[18px] font-bold tracking-tight text-ink">
          24-hour soft limit reached
        </h2>
        <p className="mt-2 text-[13.5px] leading-relaxed text-quiet">
          Sending this batch exceeds your soft warning limit of{' '}
          <strong className="num text-ink">{dailySoftLimit}</strong> invites in 24 hours. You can
          continue if you want, or cancel to keep pacing conservative.
        </p>

        <dl className="mt-5 divide-y divide-line border-y border-line text-[13.5px]">
          <div className="flex items-center justify-between py-2.5">
            <dt className="text-quiet">Sent in last 24h</dt>
            <dd className="num font-semibold text-ink">{sentLast24h}</dd>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <dt className="text-quiet">Selected in this batch</dt>
            <dd className="num font-semibold text-ink">{selectedCount}</dd>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <dt className="font-medium text-ink">Projected 24h total</dt>
            <dd className="num font-bold text-warn">{projected}</dd>
          </div>
        </dl>

        <div className="mt-6 flex justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="h-9 cursor-pointer rounded-control border border-line bg-surface px-4 text-[13px] font-medium text-ink hover:bg-hover"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onProceed}
            className="h-9 cursor-pointer rounded-control bg-accent px-4 text-[13px] font-semibold text-on-accent hover:bg-accent-hover"
          >
            Proceed and send {selectedCount}
          </button>
        </div>
      </div>
    </div>
  );
}
