import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import WorkPage from '../components/layout/WorkPage.jsx';
import RecentSearches from '../components/search/RecentSearches.jsx';
import RunSettings from '../components/search/RunSettings.jsx';
import SearchForm from '../components/search/SearchForm.jsx';
import ConfirmModal from '../components/ui/ConfirmModal.jsx';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { buildQueryPreview, tooManyValuesError } from '../lib/queryPreview.js';
import { maxFetchError } from '../lib/runSettings.js';
import { hasStagedRows, leavesReview, stagedPeople } from '../lib/stagedQueue.js';

const NOTHING_TO_FIND = 'Fill in a company, a location or a role first.';

function whyBlocked({ dbConnected, browserReady, isJobActive, hasSearch }) {
  if (!dbConnected) return 'The database is not connected. You can search when it is.';
  if (!browserReady) return 'The browser for LinkedIn is not installed. The bar below says how to install it.';
  if (isJobActive) return 'A run is active. You can search when it ends.';
  return hasSearch ? '' : NOTHING_TO_FIND;
}

/** How the fields are joined as a whole: AND, OR, or CUSTOM when the two joins differ. */
function searchMode({ company, location, role, companyLocationOp, locationRoleOp }) {
  const filledCount = [company, location, role].filter((value) => value.trim()).length;
  if (filledCount <= 1) return 'AND';
  return companyLocationOp === locationRoleOp ? companyLocationOp : 'CUSTOM';
}

export default function SearchPage() {
  const navigate = useNavigate();
  const { dbConnected, browserReady, isJobActive, job, startFetchJob, jobError, setJobError, runConfig } =
    useWorkbench();
  const { searchDraft, setSearchDraft, resetSearchForm, recentRuns } = useWorkbench();
  const { reviewData, hasUnsavedDecisions, discardQueue } = useWorkbench();

  const [isStarting, setIsStarting] = useState(false);
  const [formError, setFormError] = useState('');
  const [openDialog, setOpenDialog] = useState(''); // '' | 'replace' | 'discard'
  const companyRef = useRef(null); // Gets the focus when the button that was pressed leaves the page.

  const preview = useMemo(() => buildQueryPreview(searchDraft), [searchDraft]);
  const hasStagedQueue = hasStagedRows(reviewData);
  const blockedReason = whyBlocked({ dbConnected, browserReady, isJobActive, hasSearch: preview.hasAny });

  const startSearch = async () => {
    setOpenDialog('');
    setIsStarting(true);
    const { company, companyLocationOp, location, locationRoleOp, role } = searchDraft;
    try {
      await startFetchJob({
        company: company.trim(),
        companyLocationOp,
        location: location.trim(),
        locationRoleOp,
        role: role.trim(),
        mode: searchMode(searchDraft),
        queryPreview: preview.previewText,
        maxFetch: Number(runConfig.maxFetch),
      });
      navigate('/activity');
    } catch (err) {
      setJobError(err.message);
    } finally {
      setIsStarting(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setJobError('');
    const problem = preview.hasAny
      ? tooManyValuesError(searchDraft) || maxFetchError(runConfig.maxFetch)
      : NOTHING_TO_FIND;
    setFormError(problem);
    // The button stays enabled while a search starts, so that a failed start does not lose the focus.
    if (problem || blockedReason || isStarting) return;
    if (hasStagedQueue) setOpenDialog('replace');
    else startSearch();
  };

  const whatIsLost = leavesReview(stagedPeople(reviewData), hasUnsavedDecisions);

  return (
    <>
      <WorkPage>
        <div className="head">
          <h1>Search</h1>
          <p className="sub">Finding people only reads LinkedIn. Nothing is sent until you choose who to invite.</p>
        </div>

        {hasStagedQueue && (
          <section className="say split" aria-label="People waiting in Review">
            <p>
              <b>
                {stagedPeople(reviewData)} {reviewData.freshProfiles?.length > 1 ? 'are' : 'is'} waiting in Review.
              </b>{' '}
              A new search replaces them.
            </p>
            <div className="line" style={{ '--gap': '8px' }}>
              <Link className="b" to="/review">
                Continue review
              </Link>
              <button type="button" className="b red" onClick={() => setOpenDialog('discard')}>
                Discard list
              </button>
            </div>
          </section>
        )}

        <SearchForm
          draft={searchDraft}
          preview={preview}
          error={formError || jobError}
          blockedReason={blockedReason}
          isStarting={isStarting}
          job={job}
          companyRef={companyRef}
          onChange={setSearchDraft}
          onClear={() => {
            resetSearchForm();
            companyRef.current?.focus();
          }}
          onSubmit={handleSubmit}
        />
        <RunSettings />
        <RecentSearches runs={recentRuns} onUse={setSearchDraft} />
      </WorkPage>

      <ConfirmModal
        isOpen={openDialog === 'replace'}
        title="Find people and empty Review?"
        description={whatIsLost}
        confirmLabel="Find people"
        onCancel={() => setOpenDialog('')}
        onConfirm={startSearch}
      />

      <ConfirmModal
        isOpen={openDialog === 'discard'}
        title="Discard this list?"
        description={whatIsLost}
        confirmLabel="Discard list"
        onCancel={() => setOpenDialog('')}
        onConfirm={() => {
          setOpenDialog('');
          discardQueue();
          companyRef.current?.focus();
        }}
      />
    </>
  );
}
