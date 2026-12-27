import { useCallback, useEffect, useRef, useState } from 'react';
import { dropFromReview, hasStagedRows, hasUnsavedChoices, initialDecisions } from '../lib/stagedQueue.js';
import { SESSION_KEYS, writeSession } from '../lib/storage.js';

/** The people of the last search and what was decided about each. Kept in this tab, so a reload loses nothing. */
export function useReviewQueue(staged, initialQuery) {
  const [reviewData, setReviewData] = useState(staged?.reviewData || null);
  const [activeQuery, setActiveQuery] = useState(initialQuery);
  const [decisions, setDecisions] = useState(staged?.decisions || {});
  const [savedNotice, setSavedNotice] = useState(staged?.savedNotice || '');
  const [isUnsaved, setIsUnsaved] = useState(() => hasUnsavedChoices(staged?.decisions || {}));
  const reviewDataRef = useRef(reviewData); // For run events, which outlive the render that subscribed to them.

  useEffect(() => {
    reviewDataRef.current = reviewData;
    writeSession(SESSION_KEYS.staging, reviewData && { reviewData, activeQuery, decisions, savedNotice });
  }, [reviewData, activeQuery, decisions, savedNotice]);

  const fillReview = useCallback((found) => {
    setReviewData(found);
    setDecisions(initialDecisions(found));
    setSavedNotice('');
    setIsUnsaved(false);
  }, []);

  const clearReview = useCallback(() => {
    setReviewData(null);
    setActiveQuery(null);
    setDecisions({});
    setSavedNotice('');
    setIsUnsaved(false);
  }, []);

  const removeFromReview = useCallback((urls) => {
    if (urls.size === 0) return;
    setReviewData((prev) => dropFromReview(prev, urls));
    setDecisions((prev) => Object.fromEntries(Object.entries(prev).filter(([url]) => !urls.has(url))));
  }, []);

  return {
    reviewData,
    activeQuery,
    setActiveQuery,
    decisions,
    setDecisions,
    savedNotice,
    setSavedNotice,
    hasUnsavedDecisions: isUnsaved && Boolean(reviewData), // An emptied queue has nothing left to save.
    setHasUnsavedDecisions: setIsUnsaved,
    hasStagedRowsNow: useCallback(() => hasStagedRows(reviewDataRef.current), []),
    fillReview,
    clearReview,
    removeFromReview,
  };
}
