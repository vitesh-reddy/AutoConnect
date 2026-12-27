/** The query the URL should hold for this input, or null when it already does. */
export function nextSearchQuery(input, currentQuery) {
  const next = input.trim();
  return next === currentQuery.trim() ? null : next;
}

/**
 * Facets list only the top values, so an active filter can be missing from them. The filter ignores upper and lower
 * case and so do the counts, so "acme" in the URL is the "Acme" of the list.
 */
export function withCurrentOption(options, value) {
  if (!value || value === '__none__') return options;
  const isCurrent = (option) => option.value.toLowerCase() === value.toLowerCase();
  if (options.some(isCurrent)) return options.map((option) => (isCurrent(option) ? { ...option, value } : option));
  return [{ value, count: null }, ...options];
}
