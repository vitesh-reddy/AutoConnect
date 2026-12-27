import { buildSearchQuery } from '../automation/search/searchQuery.js';

const trimmed = (value) => String(value || '').trim();
const isOperator = (value) => value === 'AND' || value === 'OR';

/** The search in the form it is stored in. Older requests only have `mode`, which then stands for both operators. */
export function normalizeSearchContext(rawContext) {
  const { company, location, role, mode, companyLocationOp, locationRoleOp } = rawContext ?? {};
  const fields = { company: trimmed(company), location: trimmed(location), role: trimmed(role) };
  const legacyOp = mode === 'OR' ? 'OR' : 'AND';
  const built = buildSearchQuery({
    ...fields,
    mode: legacyOp,
    companyLocationOp: isOperator(companyLocationOp) ? companyLocationOp : legacyOp,
    locationRoleOp: isOperator(locationRoleOp) ? locationRoleOp : legacyOp,
  });
  return {
    ...fields,
    mode: built.mode,
    companyLocationOp: built.companyLocationOp,
    locationRoleOp: built.locationRoleOp,
    queryPreview: built.queryPreview,
  };
}

/** The `searchContext` field to store, or nothing: a request without a search must not erase the one on record. */
export function searchContextFields(rawContext) {
  const searchContext = normalizeSearchContext(rawContext);
  return searchContext.queryPreview ? { searchContext } : {};
}
