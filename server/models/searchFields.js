const OPERATOR = { type: String, enum: ['AND', 'OR'], default: 'AND' };

/** What somebody searched for, as it is stored with a person and with a run. */
export const SEARCH_FIELDS = {
  company: { type: String, default: '' },
  companyLocationOp: OPERATOR,
  location: { type: String, default: '' },
  locationRoleOp: OPERATOR,
  role: { type: String, default: '' },
  mode: { type: String, enum: ['AND', 'OR', 'CUSTOM'], default: 'AND' },
  queryPreview: { type: String, default: '' },
};
