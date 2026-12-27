import { Profile } from '../models/Profile.js';
import { escapeRegex } from '../utils/escapeRegex.js';
import { countPages } from '../utils/paging.js';

const STATUSES = ['sent', 'later', 'skipped', 'failed', 'accepted'];
const NONE = '__none__';
const RANGE_DAYS = { '7d': 7, '30d': 30 };
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CHOICES = 50;

/** The date History shows for a person. Keep it the same as `shownDate` in client/src/lib/historyRows.js. */
const SHOWN_DATE = {
  $switch: {
    branches: [
      { case: { $eq: ['$status', 'accepted'] }, then: { $ifNull: ['$acceptedAt', '$updatedAt'] } },
      { case: { $eq: ['$status', 'sent'] }, then: { $ifNull: ['$sentAt', '$updatedAt'] } },
    ],
    default: '$updatedAt',
  },
};

/** Bulk actions give many people the same date. Without `_id`, pages could repeat or drop some of them. */
const SORTS = {
  newest: { shownDate: -1, _id: -1 },
  oldest: { shownDate: 1, _id: 1 },
  name_asc: { name: 1, shownDate: -1, _id: -1 },
  company_asc: { company: 1, name: 1, _id: 1 },
};

const isBlank = (field) => ({ [field]: { $in: ['', null] } });
const isExactly = (field, value) => ({ [field]: new RegExp(`^${escapeRegex(value)}$`, 'i') });

function contains(text) {
  const pattern = new RegExp(escapeRegex(text), 'i');
  return { $or: ['name', 'headline', 'company', 'location', 'skipNote'].map((field) => ({ [field]: pattern })) };
}

function startOfRange(range) {
  const now = new Date();
  if (range === 'today') return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Object.hasOwn(RANGE_DAYS, range) ? new Date(now - RANGE_DAYS[range] * DAY_MS) : null;
}

/** One condition per filter that is set, so that each count can leave out its own. */
function readFilters({ status, q, company, location, range }) {
  const filters = {};
  if (STATUSES.includes(status)) filters.status = { status };
  if (company) filters.company = company === NONE ? isBlank('company') : isExactly('company', company);
  if (location) filters.location = location === NONE ? isBlank('location') : isExactly('location', location);
  const since = startOfRange(range);
  if (since) filters.range = { $expr: { $gte: [SHOWN_DATE, since] } };
  if (q) filters.q = contains(q);
  return filters;
}

/** The most common values of a field with their counts. "acme" and "Acme" are one, as they are for the filter. */
function countChoices(field, others) {
  return Profile.aggregate([
    { $match: { $and: [others, { [field]: { $nin: ['', null] } }] } },
    { $group: { _id: { $toLower: `$${field}` }, value: { $max: `$${field}` }, count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
    { $limit: MAX_CHOICES },
    { $project: { _id: 0, value: 1, count: 1 } },
  ]);
}

/**
 * One page of History. Every count follows the other filters: the number beside a choice is how many people that
 * choice would list.
 */
export async function listProfiles({ sort, page, limit, ...query }) {
  const filters = readFilters(query);
  const matching = ({ except } = {}) => {
    const active = Object.keys(filters).filter((name) => name !== except);
    return active.length > 0 ? { $and: active.map((name) => filters[name]) } : {};
  };
  const otherThanCompany = matching({ except: 'company' });
  const otherThanLocation = matching({ except: 'location' });

  const [items, total, statusCounts, companies, locations, blankCompanyCount, blankLocationCount] = await Promise.all([
    Profile.aggregate([
      { $match: matching() },
      { $addFields: { shownDate: SHOWN_DATE } },
      { $sort: Object.hasOwn(SORTS, sort) ? SORTS[sort] : SORTS.newest },
      { $skip: (page - 1) * limit },
      { $limit: limit },
      { $unset: 'shownDate' },
    ]),
    Profile.countDocuments(matching()),
    Profile.aggregate([{ $match: matching({ except: 'status' }) }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    countChoices('company', otherThanCompany),
    countChoices('location', otherThanLocation),
    Profile.countDocuments({ $and: [otherThanCompany, isBlank('company')] }),
    Profile.countDocuments({ $and: [otherThanLocation, isBlank('location')] }),
  ]);

  const counts = { all: 0, ...Object.fromEntries(STATUSES.map((status) => [status, 0])) };
  for (const { _id: status, count } of statusCounts) {
    if (!STATUSES.includes(status)) continue;
    counts[status] = count;
    counts.all += count;
  }

  return {
    items,
    total,
    page,
    totalPages: countPages(total, limit),
    counts,
    facets: { companies, locations, blankCompanyCount, blankLocationCount },
  };
}
