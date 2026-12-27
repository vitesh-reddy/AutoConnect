/** The filter `key` in the address, when it is one of `choices` ([{ id }]). Otherwise the default. */
export function chosenId(searchParams, key, choices, defaults) {
  const id = searchParams.get(key);
  return choices.some((choice) => choice.id === id) ? id : defaults[key];
}

export const pageNumber = (searchParams) => Math.max(1, Number.parseInt(searchParams.get('page'), 10) || 1);

/** The address after `patch`. Defaults are left out, which keeps it short. */
export function mergeListParams(searchParams, patch, defaults) {
  const next = new URLSearchParams(searchParams);
  for (const [key, value] of Object.entries(patch)) {
    if (value === defaults[key]) next.delete(key);
    else next.set(key, String(value));
  }
  return next;
}

/** The query that the address should hold for what is typed, or null when it already does. */
export function nextSearchQuery(input, currentQuery) {
  const next = input.trim();
  return next === currentQuery.trim() ? null : next;
}
