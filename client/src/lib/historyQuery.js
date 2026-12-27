import { chosenId, mergeListParams, pageNumber } from './listParams.js';

export const STATUSES = [
  { id: 'all', label: 'All' },
  { id: 'sent', label: 'Sent' },
  { id: 'accepted', label: 'Accepted' },
  { id: 'later', label: 'Later' },
  { id: 'skipped', label: 'Skipped' },
  { id: 'failed', label: 'Failed' },
];

export const DATE_RANGES = [
  { id: 'all', label: 'Any date' },
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
];

export const SORTS = [
  { id: 'newest', label: 'Newest first' },
  { id: 'oldest', label: 'Oldest first' },
  { id: 'name_asc', label: 'Name, A to Z' },
  { id: 'company_asc', label: 'Company, A to Z' },
];

export const VIEWS = [
  { id: 'list', label: 'List', button: 'List' },
  { id: 'company', label: 'Group by company', button: 'By company' },
  { id: 'date', label: 'Group by date', button: 'By date' },
];

export const PAGE_SIZES = [25, 50, 100];

/** Stands in the address and in the request for people without a company or a location. */
export const NO_VALUE = '__none__';

const DEFAULTS = {
  status: 'all',
  q: '',
  company: '',
  location: '',
  range: 'all',
  sort: 'newest',
  view: 'list',
  page: 1,
  limit: 25,
};

export function parseHistoryParams(searchParams) {
  const limit = Number.parseInt(searchParams.get('limit'), 10);
  return {
    status: chosenId(searchParams, 'status', STATUSES, DEFAULTS),
    q: searchParams.get('q') || DEFAULTS.q,
    company: searchParams.get('company') || DEFAULTS.company,
    location: searchParams.get('location') || DEFAULTS.location,
    range: chosenId(searchParams, 'range', DATE_RANGES, DEFAULTS),
    sort: chosenId(searchParams, 'sort', SORTS, DEFAULTS),
    view: chosenId(searchParams, 'view', VIEWS, DEFAULTS),
    page: pageNumber(searchParams),
    limit: PAGE_SIZES.includes(limit) ? limit : DEFAULTS.limit,
  };
}

export const mergeHistoryParams = (searchParams, patch) => mergeListParams(searchParams, patch, DEFAULTS);

/**
 * Facets list only the top values, so an active filter can be missing from them. The filter ignores upper and lower
 * case and so do the counts, so "acme" in the address is the "Acme" of the list.
 */
export function withCurrentOption(options, value) {
  if (!value || value === NO_VALUE) return options;
  const isCurrent = (option) => option.value.toLowerCase() === value.toLowerCase();
  if (options.some(isCurrent)) return options.map((option) => (isCurrent(option) ? { ...option, value } : option));
  return [{ value, count: null }, ...options];
}
