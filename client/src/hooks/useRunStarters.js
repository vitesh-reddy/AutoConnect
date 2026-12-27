import { useRef } from 'react';
import { api } from '../api/client.js';
import { createJobRecord } from '../lib/jobState.js';
import { changedSendSettings, sendSettingsError } from '../lib/runSettings.js';
import { toActiveQuery } from '../lib/stagedQueue.js';

const urlsOf = (profiles) => profiles.map((p) => p.profileUrl);

/** Starts a search, a send or a sync, one at a time, and follows it. Each throws an error with text for the user. */
export function useRunStarters({ run, review, runSettings, refreshHealth }) {
  const { attachToJob, isFollowingRun, setJobError, setActiveBatchProfiles, setLastFetchPayload } = run;
  const { clearReview, removeFromReview, setActiveQuery, setHasUnsavedDecisions } = review;
  const { settings, runConfig, updateSettings } = runSettings;
  const isStartingRef = useRef(false);

  const startOnce = async (start) => {
    if (isStartingRef.current || isFollowingRun()) throw new Error('Another run is already starting or active.');
    isStartingRef.current = true;
    try {
      setJobError('');
      return await start();
    } catch (err) {
      // The database or browser went away since the last check, or another tab's run is active:
      // show the banner with Retry, or follow that run.
      if ([409, 503].includes(err.status) || err.code === 'BROWSER_NOT_INSTALLED') refreshHealth();
      throw err;
    } finally {
      isStartingRef.current = false;
    }
  };

  const startFetchJob = (payload) =>
    startOnce(async () => {
      const { jobId } = await api.startFetch(payload);
      // Not before the run is accepted: a refused search must not cost the queue that is waiting in Review.
      clearReview();
      setActiveQuery(toActiveQuery(payload));
      setLastFetchPayload(payload);
      setActiveBatchProfiles([]);
      attachToJob(
        createJobRecord({ jobId, type: 'fetch', label: payload.queryPreview || 'People search', search: payload })
      );
      return jobId;
    });

  /** The server paces the run from its saved settings, so they must be right before anything is sent. */
  const saveSendSettings = async () => {
    if (!settings) {
      refreshHealth();
      throw new Error('Nothing was sent: your run settings have not loaded yet. Try again in a moment.');
    }
    const problem = sendSettingsError(runConfig);
    if (problem) throw new Error(`${problem} Fix it on the Search page, then send again.`);
    const changed = changedSendSettings(runConfig, settings);
    if (!changed) return;
    await updateSettings(changed).catch((err) => {
      throw new Error(`Nothing was sent: your delay settings could not be saved (${err.message}).`);
    });
  };

  const startSendJob = ({
    selectedProfiles,
    laterProfiles = [],
    skippedProfiles = [],
    searchContext = {},
    fetchedCount = 0,
    label = '',
    fromReview = false,
  }) =>
    startOnce(async () => {
      await saveSendSettings();
      const { jobId, alreadySentCount } = await api
        .startSend({ selectedProfiles, laterProfiles, skippedProfiles, searchContext, fetchedCount })
        .catch((err) => {
          if (fromReview && err.code === 'ALREADY_SENT') {
            removeFromReview(new Set(urlsOf(selectedProfiles)));
            err.message += ' They were removed from Review.';
          }
          throw err;
        });
      setActiveBatchProfiles(selectedProfiles);
      if (fromReview) setHasUnsavedDecisions(false); // Its Later and Skip choices were saved with the send.
      attachToJob(
        createJobRecord({
          jobId,
          type: 'send',
          label: label || `${selectedProfiles.length} invites`,
          fromReview,
          batch: selectedProfiles,
          savedUrls: urlsOf([...laterProfiles, ...skippedProfiles]),
          alreadySentCount,
        })
      );
      return jobId;
    });

  /** Leaves Review and the active search alone: a sync only reads who accepted. */
  const startSyncJob = () =>
    startOnce(async () => {
      const { jobId } = await api.startSync();
      setActiveBatchProfiles([]);
      attachToJob(createJobRecord({ jobId, type: 'sync', label: 'Connections sync' }));
      return jobId;
    });

  return { startFetchJob, startSendJob, startSyncJob };
}
