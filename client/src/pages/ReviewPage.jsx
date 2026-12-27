import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import WorkPage from '../components/layout/WorkPage.jsx';
import { Place, Who } from '../components/people/Person.jsx';
import ProfileAvatar from '../components/people/ProfileAvatar.jsx';
import SoftCapModal from '../components/run/SoftCapModal.jsx';
import ConfirmModal from '../components/ui/ConfirmModal.jsx';
import Empty from '../components/ui/Empty.jsx';
import ShownLine from '../components/ui/ShownLine.jsx';
import SkipList from '../components/ui/SkipList.jsx';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { hasLostFocus } from '../hooks/usePageFocus.js';
import { buildQueryPreview } from '../lib/queryPreview.js';
import { exceedsSoftCap, sendSettingsError } from '../lib/runSettings.js';
import { countOf } from '../lib/runView.js';

const DECISIONS = [
  { value: 'send', label: 'Send' },
  { value: 'later', label: 'Later' },
  { value: 'skip', label: 'Skip' },
];
const NOBODY = {
  all: 'Nobody here',
  send: 'Nobody is set to Send',
  later: 'Nobody is set to Later',
  skip: 'Nobody is set to Skip',
};

const NO_PEOPLE = [];

export default function ReviewPage() {
  const navigate = useNavigate();
  const {
    dbConnected,
    browserReady,
    dailyCount,
    runConfig,
    reviewData,
    activeQuery,
    decisions,
    setDecisions,
    savedNotice,
    setSavedNotice,
    dirtyDecisions,
    setDirtyDecisions,
    discardQueue,
    resetSearchForm,
    refreshDailyCount,
    refreshHistoryCount,
    isJobActive,
    startSendJob,
    jobError,
    setJobError,
  } = useWorkbench();

  const [filterTab, setFilterTab] = useState('all');
  const [searchText, setSearchText] = useState('');
  const [showLaterBefore, setShowLaterBefore] = useState(false);
  const [showSkippedBefore, setShowSkippedBefore] = useState(false);
  const [savingDecisions, setSavingDecisions] = useState(false);
  const [startingSend, setStartingSend] = useState(false);
  const [softCapOpen, setSoftCapOpen] = useState(false);
  const [confirmMode, setConfirmMode] = useState(null); // 'discard' | 'new_search' | null
  const [focusNoteUrl, setFocusNoteUrl] = useState(null);
  const noteInputRefs = useRef({});
  const savedNoticeRef = useRef(null);

  const freshProfiles = reviewData?.freshProfiles || NO_PEOPLE;
  const previouslyLater = reviewData?.previouslyLater || NO_PEOPLE;
  const previouslySkipped = reviewData?.previouslySkipped || NO_PEOPLE;
  const alreadySentCount = reviewData?.alreadySentCount ?? 0;

  useEffect(() => {
    if (focusNoteUrl && noteInputRefs.current[focusNoteUrl]) {
      noteInputRefs.current[focusNoteUrl].focus();
      setFocusNoteUrl(null);
    }
  }, [focusNoteUrl]);

  const found = useMemo(() => {
    const combined = [
      ...freshProfiles.map((p) => ({ ...p, bucket: 'fresh' })),
      ...(showLaterBefore ? previouslyLater.map((p) => ({ ...p, bucket: 'later_before' })) : []),
      ...(showSkippedBefore ? previouslySkipped.map((p) => ({ ...p, bucket: 'skipped_before' })) : []),
    ];
    const q = searchText.trim().toLowerCase();
    if (!q) return combined;
    return combined.filter((p) =>
      [p.name, p.headline, p.company, p.location, p.snippet].filter(Boolean).some((v) => v.toLowerCase().includes(q))
    );
  }, [freshProfiles, previouslyLater, previouslySkipped, showLaterBefore, showSkippedBefore, searchText]);
  const withDecision = (status) =>
    status === 'all' ? found : found.filter((p) => (decisions[p.profileUrl]?.status || 'send') === status);
  const rows = withDecision(filterTab);

  const counts = useMemo(() => {
    const pool = [
      ...freshProfiles,
      ...(showLaterBefore ? previouslyLater : []),
      ...(showSkippedBefore ? previouslySkipped : []),
    ];
    const c = { all: pool.length, send: 0, later: 0, skip: 0 };
    for (const p of pool) {
      const s = decisions[p.profileUrl]?.status || 'send';
      c[s] = (c[s] || 0) + 1;
    }
    return c;
  }, [freshProfiles, previouslyLater, previouslySkipped, showLaterBefore, showSkippedBefore, decisions]);

  const allPool = useMemo(
    () => [
      ...freshProfiles,
      ...(showLaterBefore ? previouslyLater : []),
      ...(showSkippedBefore ? previouslySkipped : []),
    ],
    [freshProfiles, previouslyLater, previouslySkipped, showLaterBefore, showSkippedBefore]
  );

  const selectedProfiles = allPool.filter((p) => (decisions[p.profileUrl]?.status || 'send') === 'send');
  const unsavedLaterProfiles = allPool.filter((p) => {
    const d = decisions[p.profileUrl];
    return d?.status === 'later' && !d.saved;
  });
  const unsavedSkippedProfiles = allPool.filter((p) => {
    const d = decisions[p.profileUrl];
    return d?.status === 'skip' && !d.saved;
  });

  const setRowStatus = (url, nextStatus) => {
    setDirtyDecisions(true);
    setSavedNotice('');
    setDecisions((prev) => {
      const cur = prev[url] || { status: 'send', note: '', saved: false };
      return {
        ...prev,
        [url]: {
          status: nextStatus,
          note: nextStatus === 'skip' ? cur.note : '',
          saved: false,
        },
      };
    });
    if (nextStatus === 'skip') setFocusNoteUrl(url);
  };

  const setRowNote = (url, note) => {
    setDirtyDecisions(true);
    setSavedNotice('');
    setDecisions((prev) => ({
      ...prev,
      [url]: { ...(prev[url] || { status: 'skip', saved: false }), note, saved: false },
    }));
  };

  const bulkSet = (targetStatus) => {
    if (rows.length === 0) return;
    setDirtyDecisions(true);
    setSavedNotice('');
    setDecisions((prev) => {
      const next = { ...prev };
      for (const p of rows) {
        const cur = next[p.profileUrl] || { status: 'send', note: '', saved: false };
        if (targetStatus === 'send' && cur.status === 'skip') continue;
        next[p.profileUrl] = {
          status: targetStatus,
          note: targetStatus === 'skip' ? cur.note : '',
          saved: false,
        };
      }
      return next;
    });
  };

  // The save button is disabled once everything is saved, so the focus moves on to what it did.
  useEffect(() => {
    if (savedNotice && hasLostFocus()) savedNoticeRef.current?.focus({ preventScroll: true });
  }, [savedNotice]);

  const handleSaveDecisions = async () => {
    if (savingDecisions || (unsavedLaterProfiles.length === 0 && unsavedSkippedProfiles.length === 0)) return;
    setSavingDecisions(true);
    setJobError('');
    setDirtyDecisions(false); // Before the request, so an edit made while it runs marks the queue unsaved again.
    try {
      const res = await api.saveDecisions({
        laterProfiles: unsavedLaterProfiles,
        skippedProfiles: unsavedSkippedProfiles.map((p) => ({
          ...p,
          skipNote: decisions[p.profileUrl]?.note || '',
        })),
        searchContext: activeQuery || {},
      });
      setDecisions((prev) => {
        const next = { ...prev };
        for (const p of [...unsavedLaterProfiles, ...unsavedSkippedProfiles]) {
          // Rows edited while the request was running still hold unsaved changes.
          if (prev[p.profileUrl] !== decisions[p.profileUrl]) continue;
          next[p.profileUrl] = { ...prev[p.profileUrl], saved: true };
        }
        return next;
      });
      const saved = [
        res.savedLaterCount > 0 && `${res.savedLaterCount} for later`,
        res.savedSkippedCount > 0 && `${res.savedSkippedCount} skipped`,
      ].filter(Boolean);
      setSavedNotice(saved.length > 0 ? `Saved ${saved.join(' and ')}.` : 'There was nothing left to save.');
      refreshHistoryCount();
    } catch (err) {
      setDirtyDecisions(true);
      setJobError(err.message);
    } finally {
      setSavingDecisions(false);
    }
  };

  const executeSend = async () => {
    setSoftCapOpen(false);
    setStartingSend(true);
    try {
      await startSendJob({
        selectedProfiles,
        laterProfiles: unsavedLaterProfiles,
        skippedProfiles: unsavedSkippedProfiles.map((p) => ({
          ...p,
          skipNote: decisions[p.profileUrl]?.note || '',
        })),
        searchContext: activeQuery || {},
        fetchedCount: reviewData?.totalScraped ?? freshProfiles.length,
        label: activeQuery?.queryPreview || `${selectedProfiles.length} invites`,
        fromReview: true,
      });
      navigate('/activity');
    } catch (err) {
      setJobError(err.message);
    } finally {
      setStartingSend(false);
    }
  };

  const sendBlocked = selectedProfiles.length === 0 || !dbConnected || !browserReady || isJobActive;

  // Not disabled while a send starts: that would drop the keyboard focus.
  const handleSendClick = async () => {
    if (sendBlocked || startingSend) return;
    setJobError('');
    setStartingSend(true);
    // The count in memory can be hours old, or miss invites sent from another tab.
    const { sentLast24h } = (await refreshDailyCount()) || dailyCount;
    setStartingSend(false);
    const usage = { sentLast24h, dailySoftLimit: runConfig.dailySoftLimit };
    // startSendJob reports invalid settings; a limit that is not a number can't be compared here.
    if (!sendSettingsError(runConfig) && exceedsSoftCap(usage, selectedProfiles.length)) {
      setSoftCapOpen(true);
      return;
    }
    executeSend();
  };

  const performConfirmAction = () => {
    const mode = confirmMode;
    setConfirmMode(null);
    discardQueue();
    if (mode === 'discard') resetSearchForm();
    navigate('/search');
  };

  if (!reviewData) {
    return (
      <WorkPage>
        <div className="head">
          <h1>Review</h1>
        </div>
        {jobError && (
          <p className="say bad" role="alert">
            {jobError}
          </p>
        )}
        <Empty title="Nobody to review yet" text="Find people first. They wait here until you decide who to invite.">
          <Link className="b main" to="/search">
            Find people
          </Link>
        </Empty>
      </WorkPage>
    );
  }

  const decisionOf = (profile) => decisions[profile.profileUrl] || { status: 'send', note: '', saved: false };
  const hasEarlierPeople = previouslyLater.length > 0 || previouslySkipped.length > 0;
  const unsaved = [
    unsavedLaterProfiles.length > 0 && `${unsavedLaterProfiles.length} later`,
    unsavedSkippedProfiles.length > 0 && `${unsavedSkippedProfiles.length} skipped`,
  ].filter(Boolean);
  const sendLabel = startingSend ? 'Starting…' : `Send ${countOf(selectedProfiles.length, 'invite')}`;
  const averageWaitSec = (Number(runConfig.minDelaySec) + Number(runConfig.maxDelaySec)) / 2;
  const sendingMinutes = Math.max(1, Math.round((selectedProfiles.length * averageWaitSec) / 60));

  // The label counts who the button really changes: people already set to Skip keep that choice.
  const bulkLabel = (count, name) => {
    if (count === 0 || count === allPool.length) return `Set all to ${name}`;
    return `Set ${count === 1 ? 'this one' : `these ${count}`} to ${name}`;
  };
  const notSkipped = rows.filter((p) => decisionOf(p).status !== 'skip').length;

  const clearSearch = () => setSearchText('');
  const showAll = () => {
    setFilterTab('all');
    setSearchText('');
  };
  const renderEmpty = () => {
    if (allPool.length === 0) {
      return hasEarlierPeople ? (
        <Empty
          title="Nobody new this time"
          text="Tick the boxes above to decide again on people you saved for later or skipped."
        />
      ) : (
        <Empty title="Nobody new this time" text="You already invited everyone this search found.">
          <Link className="b main" to="/search">
            Find people
          </Link>
        </Empty>
      );
    }
    return (
      <Empty
        title={searchText.trim() ? `Nobody matches “${searchText.trim()}”` : NOBODY[filterTab]}
        text={`${countOf(allPool.length, 'person is', 'people are')} in this list.`}
      >
        <button type="button" className="b main" onClick={showAll}>
          Show everyone
        </button>
      </Empty>
    );
  };
  // The send button counts everyone set to Send, also those whom a filter hides.
  const hiddenSends = selectedProfiles.length - rows.filter((p) => decisionOf(p).status === 'send').length;

  const foot = (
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
          <span ref={savedNoticeRef} role="status" tabIndex={-1}>
            {savedNotice}
          </span>
          {isJobActive && ' Another run is active. You can send when it ends.'}
          {!isJobActive &&
            !savedNotice &&
            selectedProfiles.length > 0 &&
            Number.isFinite(sendingMinutes) &&
            `Sending takes about ${countOf(sendingMinutes, 'minute')}.`}
          {hiddenSends > 0 && (
            <b>
              {' '}
              {hiddenSends === 1 ? '1 of these invites goes' : `${hiddenSends} of these invites go`} to people your
              filter hides.
            </b>
          )}
        </p>
      </div>
      <button type="button" className="b" disabled={unsaved.length === 0 || !dbConnected} onClick={handleSaveDecisions}>
        {savingDecisions ? 'Saving…' : unsaved.length > 0 ? `Save ${unsaved.join(' and ')}` : 'All choices saved'}
      </button>
      <button type="button" className="b go main-send" data-sends disabled={sendBlocked} onClick={handleSendClick}>
        {sendLabel}
      </button>
    </>
  );

  return (
    <>
      <WorkPage foot={foot}>
        <div className="head">
          <h1>Review</h1>
          <p className="sub">
            {buildQueryPreview(activeQuery ?? {}).title}. {countOf(freshProfiles.length, 'new person', 'new people')}
            {alreadySentCount > 0 && `, ${alreadySentCount} already invited left out`}.
          </p>
          <button type="button" className="b" onClick={() => setConfirmMode('new_search')}>
            Change search
          </button>
          <button type="button" className="b red" onClick={() => setConfirmMode('discard')}>
            Discard list
          </button>
        </div>

        <div className="sift">
          <div className="kinds" role="group" aria-label="Show people by decision">
            {[{ value: 'all', label: 'All' }, ...DECISIONS].map(({ value, label }) => (
              <button key={value} type="button" aria-pressed={filterTab === value} onClick={() => setFilterTab(value)}>
                {label} <span>{withDecision(value).length}</span>
              </button>
            ))}
          </div>
          <input
            className="box find"
            type="search"
            aria-label="Find a name or role"
            placeholder="Find a name or role"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
          <div className="line push" style={{ '--gap': '8px' }}>
            <button
              type="button"
              className="b"
              disabled={startingSend || notSkipped === 0}
              onClick={() => bulkSet('send')}
            >
              {bulkLabel(notSkipped, 'Send')}
            </button>
            <button
              type="button"
              className="b"
              disabled={startingSend || rows.length === 0}
              onClick={() => bulkSet('later')}
            >
              {bulkLabel(rows.length, 'Later')}
            </button>
          </div>
        </div>

        {hasEarlierPeople && (
          <div className="line" style={{ '--gap': '4px 24px' }}>
            {previouslyLater.length > 0 && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={showLaterBefore}
                  onChange={(e) => setShowLaterBefore(e.target.checked)}
                />
                <span>Also show {countOf(previouslyLater.length, 'person', 'people')} you saved for later</span>
              </label>
            )}
            {previouslySkipped.length > 0 && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={showSkippedBefore}
                  onChange={(e) => setShowSkippedBefore(e.target.checked)}
                />
                <span>Also show {countOf(previouslySkipped.length, 'person', 'people')} you skipped</span>
              </label>
            )}
          </div>
        )}

        {allPool.length > 0 && (
          <ShownLine
            text={
              rows.length < allPool.length
                ? `${rows.length} of ${countOf(allPool.length, 'person', 'people')}`
                : countOf(rows.length, 'person', 'people')
            }
            filters={
              searchText.trim() ? [{ label: 'Search', value: `“${searchText.trim()}”`, onRemove: clearSearch }] : []
            }
            onClear={clearSearch}
          />
        )}
        <p className="vh" role="status">
          {rows.length === 0 ? 'Nobody is shown' : `${countOf(rows.length, 'person', 'people')} shown`}
        </p>

        {rows.length === 0 ? (
          renderEmpty()
        ) : (
          <SkipList>
            <ul className="queue" role="list" aria-label="People to review">
              {rows.map((p) => {
                const decision = decisionOf(p);
                const tags = [
                  p.bucket === 'later_before' && 'Saved before',
                  p.bucket === 'skipped_before' && 'Skipped before',
                  p.previousError && 'Failed before',
                  decision.saved && decision.status !== 'send' && 'Saved',
                ].filter(Boolean);
                return (
                  <li key={p.profileUrl}>
                    <ProfileAvatar name={p.name} src={p.avatarUrl} />
                    <Who person={p}>{p.degree && <small>{p.degree}</small>}</Who>
                    <Place person={p} />
                    <div className="mind">
                      {tags.map((tag) => (
                        <span className={`chip ${tag === 'Failed before' ? 'failed' : ''}`} key={tag}>
                          {tag}
                        </span>
                      ))}
                      {decision.status === 'skip' ? (
                        <input
                          ref={(el) => {
                            if (el) noteInputRefs.current[p.profileUrl] = el;
                          }}
                          className="box small"
                          type="text"
                          maxLength={500}
                          aria-label={`Reason for skipping ${p.name}`}
                          placeholder="Reason (optional)"
                          value={decision.note || ''}
                          onChange={(e) => setRowNote(p.profileUrl, e.target.value)}
                        />
                      ) : (
                        p.mutualText && (
                          <span className="mutual" title={p.mutualText}>
                            {p.mutualText}
                          </span>
                        )
                      )}
                    </div>
                    <div className="choice" role="group" aria-label={`Decision for ${p.name}`}>
                      {DECISIONS.map(({ value, label }) => (
                        <button
                          key={value}
                          type="button"
                          className={value}
                          data-writes
                          aria-pressed={decision.status === value}
                          disabled={startingSend}
                          onClick={() => setRowStatus(p.profileUrl, value)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          </SkipList>
        )}
      </WorkPage>

      <SoftCapModal
        isOpen={softCapOpen}
        sentLast24h={dailyCount.sentLast24h}
        dailySoftLimit={runConfig.dailySoftLimit}
        selectedCount={selectedProfiles.length}
        onCancel={() => setSoftCapOpen(false)}
        onProceed={executeSend}
      />

      <ConfirmModal
        isOpen={Boolean(confirmMode)}
        title={confirmMode === 'discard' ? 'Discard this list?' : 'Change search?'}
        description={`${countOf(allPool.length, 'person', 'people')} will leave Review${
          dirtyDecisions ? ', with the choices you have not saved' : ''
        }. ${confirmMode === 'discard' ? 'The search is cleared too.' : 'Your search stays filled in.'} Anything already saved is still in History.`}
        confirmLabel={confirmMode === 'discard' ? 'Discard list' : 'Change search'}
        onCancel={() => setConfirmMode(null)}
        onConfirm={performConfirmAction}
      />
    </>
  );
}
