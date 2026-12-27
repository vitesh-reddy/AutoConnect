const GEO_MAP = {
  hyderabad: ['102767464', '105556991', '90009650'],
  bengaluru: ['100811329', '105214831'],
  bangalore: ['100811329', '105214831'],
  chennai: ['106888327'],
};

const COMPANY_MAP = {
  google: ['1441'],
};

function quoteTerm(term) {
  return `"${String(term).replace(/"/g, '').trim()}"`;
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

/**
 * Mirrors server/automation/search.js `buildSearchQuery` (single value per field,
 * AND/OR switches strictly between fields).
 */
export function buildQueryPreview(query) {
  const { companyLocationOp = 'AND', locationRoleOp = 'AND' } = query;
  const company = (query.company || '').trim();
  const location = (query.location || '').trim();
  const role = (query.role || '').trim();

  const activeFields = [];
  if (company) activeFields.push({ key: 'company', value: company, label: `at ${company}` });
  if (location) activeFields.push({ key: 'location', value: location, label: `in ${location}` });
  if (role) activeFields.push({ key: 'role', value: role, label: `working as ${role}` });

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
    if (company && COMPANY_MAP[company.toLowerCase()]) {
      nativeFilters.push(`Company filter: ${company}`);
    }
    if (location && GEO_MAP[location.toLowerCase()]) {
      nativeFilters.push(`Location filter: ${location}`);
    }
  }

  const previewText = combineClauses(
    activeFields.map((f) => ({ clause: quoteTerm(f.value), joinAfter: f.joinAfter }))
  );

  const summaryParts = activeFields.map((f, idx) =>
    idx === activeFields.length - 1 ? f.label : `${f.label} ${f.joinAfter.toLowerCase()}`
  );
  const people = allBetweenAnd ? activeFields.map((f) => f.label) : summaryParts;

  return {
    previewText,
    title: ['People', ...people].join(' '), // The same search as a heading.
    plainSummary: activeFields.length > 0 ? `Find people ${summaryParts.join(' ')}.` : '',
    nativeFilters,
    hasAny: activeFields.length > 0,
  };
}
