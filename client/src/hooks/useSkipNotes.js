import { useState } from 'react';
import { api } from '../api/client.js';
import { mergeNoteDrafts } from '../lib/historyRows.js';

const SAVED_SHOWN_MS = 2000;

/** The skip notes in History: what is typed for each person, and whether it was saved. */
export function useSkipNotes() {
  const [drafts, setDrafts] = useState({});
  const [status, setStatus] = useState({});
  const setStatusOf = (id, { saved = false, error = '' }) => setStatus((prev) => ({ ...prev, [id]: { saved, error } }));

  const save = async (item, onSaved) => {
    const id = item._id;
    const note = (drafts[id] ?? '').trim();
    if (note === (item.skipNote || '').trim()) return;
    setStatusOf(id, {});
    try {
      const updated = await api.updateProfile(id, { skipNote: note });
      onSaved(updated);
      setDrafts((prev) => ((prev[id] ?? '').trim() === note ? { ...prev, [id]: updated.skipNote || '' } : prev));
      setStatusOf(id, { saved: true });
      setTimeout(() => {
        setStatus((prev) => (prev[id]?.saved ? { ...prev, [id]: { saved: false, error: '' } } : prev));
      }, SAVED_SHOWN_MS);
    } catch (err) {
      setStatusOf(id, { error: err.message });
    }
  };

  return {
    keepUnsavedNotes: (before, items) => setDrafts((prev) => mergeNoteDrafts(prev, before, items)),
    /** What the note field of one person needs. `onSaved` gets the person as the server stored them. */
    noteOf: (item, onSaved) => ({
      value: drafts[item._id] ?? '',
      status: status[item._id] || {},
      onChange: (value) => setDrafts((prev) => ({ ...prev, [item._id]: value })),
      onSave: () => save(item, onSaved),
      onRevert: () => {
        setDrafts((prev) => ({ ...prev, [item._id]: item.skipNote || '' }));
        setStatusOf(item._id, {});
      },
    }),
  };
}
