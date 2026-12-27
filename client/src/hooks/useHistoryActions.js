import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { bulkResultMessage, confirmStillSendable, sharedSearchContext } from '../lib/historyRows.js';
import { MAX_PER_RUN } from '../lib/historyText.js';
import { useDailyLimitCheck } from './useDailyLimitCheck.js';
import { useRowFocus } from './useRowFocus.js';

const LIST_CHANGED = 'Nothing was sent: this list has changed since it loaded.';
const idsOf = (items) => items.map((item) => item._id);

/**
 * Moves, skips, removes and invites people from History, one action at a time. `list` comes from `useListData`, and
 * `listParams` are what it was asked for. `showResult` gets { text, isError, isComplete }, or null.
 */
export function useHistoryActions({ list, listParams, selectedRows, deselect, titleRef, showResult }) {
  const navigate = useNavigate();
  const { refreshHistoryCount, startSendJob } = useWorkbench();
  const isOverDailyLimit = useDailyLimitCheck();
  const [busy, setBusy] = useState(null); // { ids, text, isAll }: the people whom the action under way is about
  const [pendingSend, setPendingSend] = useState(null); // { items, label, sendParams }: waits for a yes to the limit
  const isBusyRef = useRef(false);
  const rememberFocus = useRowFocus({ ...list, isBusy: busy !== null, selectedRows, titleRef });

  /** One action at a time: a double click must not send, skip or remove twice. Resolves true on success. */
  const runExclusive = async (action, items, text = 'Saving…', isAll = false) => {
    if (isBusyRef.current) return false;
    isBusyRef.current = true;
    rememberFocus();
    setBusy({ ids: new Set(idsOf(items)), text, isAll });
    showResult(null);
    try {
      await action();
      return true;
    } catch (err) {
      showResult({ text: err.message, isError: true });
      return false;
    } finally {
      isBusyRef.current = false;
      setBusy(null);
    }
  };

  /** Waits for the new list, so that a changed person says "Saving…" until the row shows the change. */
  const finishAction = async (verb, done, items, suffix) => {
    refreshHistoryCount();
    await list.refreshList();
    showResult({ text: bulkResultMessage(verb, done, items.length, suffix), isComplete: done >= items.length });
    deselect(items);
  };

  // Single rows use the bulk routes too: those refuse a row that was sent or accepted after this list loaded.
  const moveToLater = (items) =>
    runExclusive(async () => {
      const { updatedCount } = await api.bulkUpdateProfiles({ ids: idsOf(items), status: 'later' });
      await finishAction('Moved', updatedCount, items, ' to Later');
    }, items);

  const moveToSkipped = (items, skipNote = '') =>
    runExclusive(async () => {
      const note = skipNote ? { skipNote } : {};
      const { updatedCount } = await api.bulkUpdateProfiles({ ids: idsOf(items), status: 'skipped', ...note });
      await finishAction('Skipped', updatedCount, items);
    }, items);

  const remove = (items, onRemoved) =>
    runExclusive(async () => {
      const { deletedCount } = await api.bulkDeleteProfiles(idsOf(items));
      onRemoved?.();
      await finishAction('Removed', deletedCount, items);
    }, items);

  const startSend = ({ items, label, sendParams }) =>
    runExclusive(
      async () => {
        setPendingSend(null);
        // A run, another tab or a wait on the daily limit may have changed these people since the list loaded.
        const fresh = await api.listProfiles(sendParams);
        const ready = confirmStillSendable(items, fresh.items);
        if (!ready) {
          list.refreshList();
          throw new Error(`${LIST_CHANGED} Check the updated rows, then send again.`);
        }
        await startSendJob({
          selectedProfiles: ready,
          searchContext: sharedSearchContext(ready),
          fetchedCount: ready.length,
          label,
        });
        navigate('/activity');
      },
      items,
      'Starting…'
    );

  const send = async (items, label, sendParams = listParams) => {
    if (items.length === 0) return;
    let isOver = false;
    const isChecked = await runExclusive(
      async () => {
        isOver = await isOverDailyLimit(items.length);
      },
      items,
      'Starting…'
    );
    if (!isChecked) return;
    if (isOver) setPendingSend({ items, label, sendParams });
    else await startSend({ items, label, sendParams });
  };

  /** Sends to everyone with this status under the filters, also on the other pages, up to what one run takes. */
  const sendAll = async (status, label) => {
    const sendParams = { ...listParams, status, page: 1, limit: MAX_PER_RUN };
    let items = [];
    await runExclusive(
      async () => {
        const answer = await api.listProfiles(sendParams);
        if (answer.total !== list.data.total) {
          list.refreshList();
          throw new Error(`${LIST_CHANGED} Check the updated count, then send again.`);
        }
        items = answer.items;
      },
      list.rows,
      'Starting…',
      true
    );
    await send(items, label, sendParams);
  };

  return {
    busy,
    rememberFocus,
    moveToLater,
    moveToSkipped,
    remove,
    send,
    sendAll,
    pendingSend,
    cancelSend: () => setPendingSend(null),
    confirmSend: () => startSend(pendingSend),
  };
}
