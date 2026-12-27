/** The query the URL should hold for this input, or null when it already does. */
export function nextSearchQuery(input, currentQuery) {
  const next = input.trim();
  return next === currentQuery.trim() ? null : next;
}

/** Facets list only the top values, so an active filter can be missing from them. */
export function withCurrentOption(options, value) {
  if (!value || value === '__none__' || options.some((option) => option.value === value)) return options;
  return [{ value, count: null }, ...options];
}
