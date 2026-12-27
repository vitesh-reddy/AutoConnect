import { formatDateGroupLabel } from './format.js';

const ACTIONABLE_STATUSES = new Set(['later', 'failed', 'skipped']);
const SENDABLE_STATUSES = new Set(['later', 'failed']);

export const isActionable = (item) => ACTIONABLE_STATUSES.has(item.status);

/** Never includes sent and accepted people, who must not be invited twice. */
export const pickSendable = (items) => items.filter((item) => SENDABLE_STATUSES.has(item.status));

export const pickForLater = (items) => items.filter((item) => ['skipped', 'failed'].includes(item.status));
export const pickForSkip = (items) => items.filter((item) => ['later', 'failed'].includes(item.status));

/** Drops selected ids that left the list or can no longer be acted on. */
export function reconcileSelection(selectedIds, items) {
  const allowed = new Set(items.filter(isActionable).map((item) => item._id));
  const kept = [...selectedIds].filter((id) => allowed.has(id));
  return kept.length === selectedIds.size ? selectedIds : new Set(kept);
}

/** The current records of the rows about to be sent, or null when one of them changed status or left the list. */
export function confirmStillSendable(rows, freshItems) {
  const fresh = new Map(pickSendable(freshItems).map((item) => [item._id, item]));
  const current = rows.map((row) => fresh.get(row._id));
  return current.every(Boolean) ? current : null;
}

/** The notes of a refreshed list, except where the user typed something that is not saved yet. */
export function mergeNoteDrafts(drafts, prevItems, nextItems) {
  const savedBefore = new Map(prevItems.map((item) => [item._id, item.skipNote || '']));
  const merged = {};
  for (const item of nextItems) {
    const draft = drafts[item._id];
    const isUnsaved = draft !== undefined && savedBefore.has(item._id) && draft !== savedBefore.get(item._id);
    merged[item._id] = isUnsaved ? draft : item.skipNote || '';
  }
  return merged;
}

export function bulkResultMessage(verb, done, requested, suffix = '') {
  const noun = requested === 1 ? 'person' : 'people';
  if (done === 0) {
    return `Nothing ${verb.toLowerCase()}: ${requested === 1 ? 'this person' : 'these people'} changed after the list loaded.`;
  }
  if (done >= requested) return `${verb} ${done} ${noun}${suffix}.`;
  return `${verb} ${done} of ${requested} ${noun}${suffix}. The rest changed after this list loaded, so they were left as they are.`;
}

/** The search shared by every row, so the run log can name it. Rows from different searches share none. */
export function sharedSearchContext(items) {
  const [first, ...rest] = items.map((item) => item.searchContext || {});
  return first && rest.every((ctx) => JSON.stringify(ctx) === JSON.stringify(first)) ? first : {};
}

/** The server sorts and filters by the same date (`SHOWN_DATE`). */
export function shownDate({ status, acceptedAt, sentAt, updatedAt }) {
  if (status === 'accepted') return acceptedAt || updatedAt;
  return status === 'sent' ? sentAt || updatedAt : updatedAt;
}

/** The rows in the groups of a view: [{ label, items }]. The plain list is one group without a label. */
export function groupRows(rows, view) {
  if (view === 'list') return [{ label: '', items: rows }];
  const groups = new Map();
  for (const item of rows) {
    const label = view === 'company' ? item.company || 'No company listed' : formatDateGroupLabel(shownDate(item));
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(item);
  }
  return [...groups].map(([label, items]) => ({ label, items }));
}
