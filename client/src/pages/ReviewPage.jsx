import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import WorkPage from '../components/layout/WorkPage.jsx';
import EarlierPeople from '../components/review/EarlierPeople.jsx';
import ReviewEmpty, { NothingToReview } from '../components/review/ReviewEmpty.jsx';
import ReviewFoot from '../components/review/ReviewFoot.jsx';
import ReviewRow, { DECISIONS } from '../components/review/ReviewRow.jsx';
import SoftCapModal from '../components/run/SoftCapModal.jsx';
import ConfirmModal from '../components/ui/ConfirmModal.jsx';
import ShownLine from '../components/ui/ShownLine.jsx';
import SkipList from '../components/ui/SkipList.jsx';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { useDailyLimitCheck } from '../hooks/useDailyLimitCheck.js';
import { useReviewDecisions } from '../hooks/useReviewDecisions.js';
import { hasLostFocus } from '../lib/focus.js';
import { countOf } from '../lib/format.js';
import { buildQueryPreview } from '../lib/queryPreview.js';
import { leavesReview } from '../lib/stagedQueue.js';

const FILTERS = [{ value: 'all', label: 'All' }, ...DECISIONS];

const matchesText = (person, text) =>
  [person.name, person.headline, person.company, person.location, person.snippet]
    .filter(Boolean)
    .some((value) => value.toLowerCase().includes(text.toLowerCase()));

export default function ReviewPage() {
  const navigate = useNavigate();
  const { dbConnected, browserReady, isJobActive, startSendJob, jobError, setJobError } = useWorkbench();
  const { reviewData, activeQuery, savedNotice, hasUnsavedDecisions, discardQueue, resetSearchForm } = useWorkbench();
  const isOverDailyLimit = useDailyLimitCheck();

  const [filter, setFilter] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [isLaterShown, setIsLaterShown] = useState(false);
  const [isSkippedShown, setIsSkippedShown] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isLimitDialogOpen, setIsLimitDialogOpen] = useState(false);
  const [leaveMode, setLeaveMode] = useState(null); // 'discard' | 'new_search' | null
  const [focusNoteUrl, setFocusNoteUrl] = useState(null);
  const noteInputsRef = useRef({});
  const savedNoticeRef = useRef(null);

  const { freshProfiles = [], previouslyLater = [], previouslySkipped = [], alreadySentCount = 0 } = reviewData ?? {};
  const people = [
    ...freshProfiles,
    ...(isLaterShown ? previouslyLater : []),
    ...(isSkippedShown ? previouslySkipped : []),
  ];
  const decisions = useReviewDecisions(people);
  const { decisionOf, toSend, unsavedLater, unsavedSkipped } = decisions;

  useEffect(() => {
    if (focusNoteUrl && noteInputsRef.current[focusNoteUrl]) {
      noteInputsRef.current[focusNoteUrl].focus();
      setFocusNoteUrl(null);
    }
  }, [focusNoteUrl]);

  // The save button is disabled once everything is saved, so the focus moves on to what it did.
  useEffect(() => {
    if (savedNotice && hasLostFocus()) savedNoticeRef.current?.focus({ preventScroll: true });
  }, [savedNotice]);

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
        <NothingToReview />
      </WorkPage>
    );
  }

  const earlierDecision = (person) => {
    if (previouslyLater.includes(person)) return 'Saved before';
    return previouslySkipped.includes(person) ? 'Skipped before' : '';
  };
  const searchText = searchInput.trim();
  const found = searchText ? people.filter((person) => matchesText(person, searchText)) : people;
  const withDecision = (rows, status) =>
    status === 'all' ? rows : rows.filter((person) => decisionOf(person).status === status);
  const rows = withDecision(found, filter);
  const countWith = (status) => withDecision(people, status).length;

  const startSend = async () => {
    setIsLimitDialogOpen(false);
    setIsStarting(true);
    try {
      await startSendJob({
        selectedProfiles: toSend,
        laterProfiles: unsavedLater,
        skippedProfiles: unsavedSkipped,
        searchContext: activeQuery || {},
        fetchedCount: reviewData.totalScraped ?? freshProfiles.length,
        label: activeQuery?.queryPreview || `${toSend.length} invites`,
        fromReview: true,
      });
      navigate('/activity');
    } catch (err) {
      setJobError(err.message);
    } finally {
      setIsStarting(false);
    }
  };

  const isSendBlocked = toSend.length === 0 || !dbConnected || !browserReady || isJobActive;

  // The button is not disabled while a send starts: that would drop the keyboard focus.
  const handleSend = async () => {
    if (isSendBlocked || isStarting) return;
    setJobError('');
    setIsStarting(true);
    const isOver = await isOverDailyLimit(toSend.length);
    setIsStarting(false);
    if (isOver) setIsLimitDialogOpen(true);
    else startSend();
  };

  const decide = (person, status) => {
    decisions.decide(person.profileUrl, status);
    if (status === 'skip') setFocusNoteUrl(person.profileUrl);
  };

  const leaveReview = () => {
    setLeaveMode(null);
    discardQueue();
    if (leaveMode === 'discard') resetSearchForm();
    navigate('/search');
  };

  // The label counts who the button really changes: people already set to Skip keep that choice.
  const setAllLabel = (count, name) => {
    if (count === 0 || count === people.length) return `Set all to ${name}`;
    return `Set ${count === 1 ? 'this one' : `these ${count}`} to ${name}`;
  };
  const notSkippedCount = rows.filter((person) => decisionOf(person).status !== 'skip').length;

  const foot = (
    <ReviewFoot
      counts={{ send: toSend.length, later: countWith('later'), skip: countWith('skip') }}
      hiddenSendCount={toSend.length - withDecision(rows, 'send').length}
      unsavedLaterCount={unsavedLater.length}
      unsavedSkippedCount={unsavedSkipped.length}
      isSaving={decisions.isSaving}
      onSave={decisions.save}
      isStarting={isStarting}
      isSendBlocked={isSendBlocked}
      onSend={handleSend}
      noticeRef={savedNoticeRef}
    />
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
          <button type="button" className="b" onClick={() => setLeaveMode('new_search')}>
            Change search
          </button>
          <button type="button" className="b red" onClick={() => setLeaveMode('discard')}>
            Discard list
          </button>
        </div>

        <div className="sift">
          <div className="kinds" role="group" aria-label="Show people by decision">
            {FILTERS.map(({ value, label }) => (
              <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>
                {label} <span>{withDecision(found, value).length}</span>
              </button>
            ))}
          </div>
          <input
            className="box find"
            type="search"
            aria-label="Find a name or role"
            placeholder="Find a name or role"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
          <div className="line push" style={{ '--gap': '8px' }}>
            <button
              type="button"
              className="b"
              disabled={isStarting || notSkippedCount === 0}
              onClick={() => decisions.decideAll(rows, 'send')}
            >
              {setAllLabel(notSkippedCount, 'Send')}
            </button>
            <button
              type="button"
              className="b"
              disabled={isStarting || rows.length === 0}
              onClick={() => decisions.decideAll(rows, 'later')}
            >
              {setAllLabel(rows.length, 'Later')}
            </button>
          </div>
        </div>

        <EarlierPeople
          laterCount={previouslyLater.length}
          skippedCount={previouslySkipped.length}
          isLaterShown={isLaterShown}
          isSkippedShown={isSkippedShown}
          onLater={setIsLaterShown}
          onSkipped={setIsSkippedShown}
        />

        {people.length > 0 && (
          <ShownLine
            text={
              rows.length < people.length
                ? `${rows.length} of ${countOf(people.length, 'person', 'people')}`
                : countOf(rows.length, 'person', 'people')
            }
            filters={
              searchText ? [{ label: 'Search', value: `“${searchText}”`, onRemove: () => setSearchInput('') }] : []
            }
            onClear={() => setSearchInput('')}
          />
        )}
        <p className="vh" role="status">
          {rows.length === 0 ? 'Nobody is shown' : `${countOf(rows.length, 'person', 'people')} shown`}
        </p>

        {rows.length === 0 ? (
          <ReviewEmpty
            total={people.length}
            hasEarlierPeople={previouslyLater.length > 0 || previouslySkipped.length > 0}
            searchText={searchText}
            filter={filter}
            onShowAll={() => {
              setFilter('all');
              setSearchInput('');
            }}
          />
        ) : (
          <SkipList>
            <ul className="queue" role="list" aria-label="People to review">
              {rows.map((person) => (
                <ReviewRow
                  key={person.profileUrl}
                  person={person}
                  earlier={earlierDecision(person)}
                  decision={decisionOf(person)}
                  disabled={isStarting}
                  noteRef={(el) => {
                    if (el) noteInputsRef.current[person.profileUrl] = el;
                  }}
                  onNote={(note) => decisions.setNote(person.profileUrl, note)}
                  onDecide={(status) => decide(person, status)}
                />
              ))}
            </ul>
          </SkipList>
        )}
      </WorkPage>

      <SoftCapModal
        isOpen={isLimitDialogOpen}
        selectedCount={toSend.length}
        onCancel={() => setIsLimitDialogOpen(false)}
        onProceed={startSend}
      />

      <ConfirmModal
        isOpen={Boolean(leaveMode)}
        title={leaveMode === 'discard' ? 'Discard this list?' : 'Change search?'}
        description={leavesReview(
          countOf(people.length, 'person', 'people'),
          hasUnsavedDecisions,
          leaveMode === 'discard' ? 'The search is cleared too.' : 'Your search stays filled in.'
        )}
        confirmLabel={leaveMode === 'discard' ? 'Discard list' : 'Change search'}
        onCancel={() => setLeaveMode(null)}
        onConfirm={leaveReview}
      />
    </>
  );
}
