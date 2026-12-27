import { useWorkbench } from '../../context/WorkbenchContext.jsx';
import { countOf } from '../../lib/format.js';

/** The bar under Review. `counts` is { send, later, skip }, `hiddenSendCount` those on Send whom a filter hides. */
export default function ReviewFoot({
  counts,
  hiddenSendCount,
  unsavedLaterCount,
  unsavedSkippedCount,
  isSaving,
  onSave,
  isStarting,
  isSendBlocked,
  onSend,
  noticeRef,
}) {
  const { dbConnected, isJobActive, jobError, savedNotice, runConfig } = useWorkbench();
  const unsaved = [
    unsavedLaterCount > 0 && `${unsavedLaterCount} later`,
    unsavedSkippedCount > 0 && `${unsavedSkippedCount} skipped`,
  ].filter(Boolean);
  const averageWaitSec = (Number(runConfig.minDelaySec) + Number(runConfig.maxDelaySec)) / 2;
  const sendingMinutes = Math.max(1, Math.round((counts.send * averageWaitSec) / 60));
  const isTimeShown = !isJobActive && !savedNotice && counts.send > 0 && Number.isFinite(sendingMinutes);
  return (
    <>
      {jobError && (
        <p className="say bad" role="alert">
          {jobError}
        </p>
      )}
      <div className="sum">
        <p>
          <b>{counts.send}</b> to send, <b>{counts.later}</b> later, <b>{counts.skip}</b> skipped
        </p>
        <p className="quiet small">
          <span ref={noticeRef} role="status" tabIndex={-1}>
            {savedNotice}
          </span>
          {isJobActive && ' Another run is active. You can send when it ends.'}
          {isTimeShown && `Sending takes about ${countOf(sendingMinutes, 'minute')}.`}
          {hiddenSendCount > 0 && (
            <b>
              {' '}
              {hiddenSendCount === 1 ? '1 of these invites goes' : `${hiddenSendCount} of these invites go`} to people
              your filter hides.
            </b>
          )}
        </p>
      </div>
      <button type="button" className="b" disabled={unsaved.length === 0 || !dbConnected} onClick={onSave}>
        {isSaving ? 'Saving…' : unsaved.length > 0 ? `Save ${unsaved.join(' and ')}` : 'All choices saved'}
      </button>
      <button type="button" className="b go main-send" data-sends disabled={isSendBlocked} onClick={onSend}>
        {isStarting ? 'Starting…' : `Send ${countOf(counts.send, 'invite')}`}
      </button>
    </>
  );
}
