import { useState } from 'react';
import { api } from '../api/client.js';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { decisionFor } from '../lib/stagedQueue.js';

/** The choices on the Review page. `people` are those in its list, whether or not a filter hides them. */
export function useReviewDecisions(people) {
  const {
    activeQuery,
    decisions,
    setDecisions,
    setSavedNotice,
    setHasUnsavedDecisions,
    setJobError,
    refreshHistoryCount,
  } = useWorkbench();
  const [isSaving, setIsSaving] = useState(false);

  const decisionOf = ({ profileUrl }) => decisionFor(decisions, profileUrl);
  const withStatus = (status) => people.filter((person) => decisionOf(person).status === status);
  const toSend = withStatus('send');
  const unsavedLater = withStatus('later').filter((person) => !decisionOf(person).saved);
  const unsavedSkipped = withStatus('skip')
    .filter((person) => !decisionOf(person).saved)
    .map((person) => ({ ...person, skipNote: decisionOf(person).note }));

  const change = (update) => {
    setHasUnsavedDecisions(true);
    setSavedNotice('');
    setDecisions(update);
  };

  const decide = (profileUrl, status) =>
    change((prev) => {
      const note = status === 'skip' ? decisionFor(prev, profileUrl).note : '';
      return { ...prev, [profileUrl]: { status, note, saved: false } };
    });

  const setNote = (profileUrl, note) =>
    change((prev) => ({ ...prev, [profileUrl]: { ...decisionFor(prev, profileUrl), note, saved: false } }));

  /** Sets everyone in `rows` to Send or Later. Send leaves out people who are on Skip. */
  const decideAll = (rows, status) => {
    if (rows.length === 0) return;
    change((prev) => {
      const next = { ...prev };
      for (const { profileUrl } of rows) {
        if (status === 'send' && decisionFor(prev, profileUrl).status === 'skip') continue;
        next[profileUrl] = { status, note: '', saved: false };
      }
      return next;
    });
  };

  const save = async () => {
    if (isSaving || (unsavedLater.length === 0 && unsavedSkipped.length === 0)) return;
    setIsSaving(true);
    setJobError('');
    setHasUnsavedDecisions(false); // Before the request, so a choice made while it runs counts as unsaved again.
    try {
      const { savedLaterCount, savedSkippedCount } = await api.saveDecisions({
        laterProfiles: unsavedLater,
        skippedProfiles: unsavedSkipped,
        searchContext: activeQuery || {},
      });
      setDecisions((prev) => {
        const next = { ...prev };
        for (const { profileUrl } of [...unsavedLater, ...unsavedSkipped]) {
          if (prev[profileUrl] !== decisions[profileUrl]) continue; // Changed while the request was running.
          next[profileUrl] = { ...prev[profileUrl], saved: true };
        }
        return next;
      });
      const saved = [
        savedLaterCount > 0 && `${savedLaterCount} for later`,
        savedSkippedCount > 0 && `${savedSkippedCount} skipped`,
      ].filter(Boolean);
      setSavedNotice(saved.length > 0 ? `Saved ${saved.join(' and ')}.` : 'There was nothing left to save.');
      refreshHistoryCount();
    } catch (err) {
      setHasUnsavedDecisions(true);
      setJobError(err.message);
    } finally {
      setIsSaving(false);
    }
  };

  return { decisionOf, toSend, unsavedLater, unsavedSkipped, decide, setNote, decideAll, save, isSaving };
}
