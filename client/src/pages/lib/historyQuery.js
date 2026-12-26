/** The query the URL should hold for this input, or null when it already does. */
export function nextSearchQuery(input, currentQuery) {
  const next = input.trim();
  return next === currentQuery.trim() ? null : next;
}

export function pageWindow({ page, total, limit }) {
  const start = (page - 1) * limit + 1;
  if (total === 0 || start > total) return { start: 0, end: 0 };
  return { start, end: Math.min(total, page * limit) };
}

/** Facets list only the top values, so an active filter can be missing from them. */
export function withCurrentOption(options, value) {
  if (!value || value === '__none__' || options.some((option) => option.value === value)) return options;
  return [{ value, count: null }, ...options];
}
