/** `index` already counts the profile being visited, which is not processed yet. */
export function sendProgressView(progress) {
  const total = progress?.total ?? 0;
  const index = progress?.index ?? 0;
  const done = Math.max(0, progress?.state === 'visiting' ? index - 1 : index);
  return { done, total, pct: total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0 };
}
