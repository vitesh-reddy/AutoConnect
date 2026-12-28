const GEO_MAP = {
  hyderabad: ['102767464', '105556991', '90009650'],
  bengaluru: ['100811329', '105214831'],
  bangalore: ['100811329', '105214831'],
  chennai: ['106888327'],
};

const COMPANY_MAP = {
  google: ['1441'],
};

/** The limit and the way values are split are those of server/automation/search/searchQuery.js. */
const MAX_VALUES = 5;

const withoutQuotes = (text) => text.replace(/["“”]/g, '').trim();

/** "Pune, Mumbai" is two values. A comma inside quotes belongs to the name. Repeated values count once. */
export function splitValues(text) {
  const parts = text.replace(/[“”]/g, '"').match(/(?:"[^"]*"|[^,])+/g) ?? [];
  const byKey = new Map();
  for (const value of parts.map(withoutQuotes)) {
    const key = value.toLowerCase();
    if (value && !byKey.has(key)) byKey.set(key, value);
  }
  return [...byKey.values()];
}

export function tooManyValuesError({ location, role }) {
  return [location, role].some((text) => splitValues(text).length > MAX_VALUES)
    ? `Use up to ${MAX_VALUES} locations and ${MAX_VALUES} roles in one search.`
    : '';
}

/** "Pune, Mumbai or Chennai". In such a list, a name with a comma of its own keeps its quotes. */
function eitherOf(values) {
  if (values.length < 2) return values.join('');
  const names = values.map((value) => (value.includes(',') ? `"${value}"` : value));
  return `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}

const isKnown = (ids, values) => values.length > 0 && values.every((value) => Object.hasOwn(ids, value.toLowerCase()));

function fieldClause({ values }, isAlone) {
  const clause = values.map((value) => `"${value}"`).join(' OR ');
  return values.length > 1 && !isAlone ? `(${clause})` : clause;
}

function combineClauses(entries) {
  if (entries.length === 0) return '';
  if (entries.length === 1) return entries[0].clause;

  const ops = entries.slice(0, -1).map((e) => e.joinAfter);
  if (ops.every((op) => op === ops[0])) {
    return entries.map((e) => e.clause).join(` ${ops[0]} `);
  }

  let acc = entries[0].clause;
  for (let i = 1; i < entries.length; i++) {
    const op = entries[i - 1].joinAfter;
    const isLast = i === entries.length - 1;
    acc = isLast ? `${acc} ${op} ${entries[i].clause}` : `(${acc} ${op} ${entries[i].clause})`;
  }
  return acc;
}

/** Must match `buildSearchQuery` on the server, which makes the search itself. */
export function buildQueryPreview(query) {
  const { companyLocationOp = 'AND', locationRoleOp = 'AND' } = query;
  const companies = [withoutQuotes(query.company || '')].filter(Boolean); // One name: "Acme, Inc." has a comma too.
  const locations = splitValues(query.location || '');
  const roles = splitValues(query.role || '');

  const activeFields = [
    { key: 'company', values: companies, label: `at ${eitherOf(companies)}` },
    { key: 'location', values: locations, label: `in ${eitherOf(locations)}` },
    { key: 'role', values: roles, label: `working as ${eitherOf(roles)}` },
  ].filter(({ values }) => values.length > 0);

  for (let i = 0; i < activeFields.length - 1; i++) {
    const cur = activeFields[i];
    const next = activeFields[i + 1];
    if (cur.key === 'company' && next.key === 'location') {
      cur.joinAfter = companyLocationOp;
    } else if (cur.key === 'location' && next.key === 'role') {
      cur.joinAfter = locationRoleOp;
    } else {
      cur.joinAfter = companyLocationOp;
    }
  }

  const ops = activeFields.slice(0, -1).map((f) => f.joinAfter);
  const allBetweenAnd = ops.every((op) => op === 'AND');
  const nativeFilters = [];

  if (allBetweenAnd) {
    if (isKnown(COMPANY_MAP, companies)) nativeFilters.push(`Company filter: ${eitherOf(companies)}`);
    if (isKnown(GEO_MAP, locations)) nativeFilters.push(`Location filter: ${eitherOf(locations)}`);
  }

  const previewText = combineClauses(
    activeFields.map((f) => ({ clause: fieldClause(f, activeFields.length === 1), joinAfter: f.joinAfter }))
  );

  // The comma keeps the "or" between two values apart from the "and" or "or" between two fields.
  const comma = activeFields.some(({ values }) => values.length > 1) ? ',' : '';
  const summaryParts = activeFields.map((f, idx) =>
    idx === activeFields.length - 1 ? f.label : `${f.label}${comma} ${f.joinAfter.toLowerCase()}`
  );
  const people = allBetweenAnd ? activeFields.map((f) => f.label) : summaryParts;

  return {
    previewText,
    title: ['People', ...people].join(' '),
    plainSummary: activeFields.length > 0 ? `Find people ${summaryParts.join(' ')}.` : '',
    nativeFilters,
    hasAny: activeFields.length > 0,
  };
}
