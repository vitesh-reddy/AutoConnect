import { Link } from 'react-router-dom';
import { jobPage } from '../../lib/jobState.js';
import AndOr from './AndOr.jsx';

export const FORM_ID = 'search-form';

/** "with its own company filter set to Google", from the preview's "Company filter: Google". */
function describeFilters(nativeFilters) {
  if (nativeFilters.length === 0) return '';
  const filters = nativeFilters.map((filter) =>
    filter.replace(/^(\w+) filter: /, (_, field) => `${field.toLowerCase()} filter set to `)
  );
  return `, with its own ${filters.join(' and ')}`;
}

function Field({ id, label, inputRef, value, onChange }) {
  return (
    <label className="boxed">
      <span>{label}</span>
      <input
        ref={inputRef}
        id={id}
        className="box"
        type="text"
        placeholder={`Any ${label.toLowerCase()}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

/** The three search fields. `preview`, from `buildQueryPreview`, says in words what they will find. */
export default function SearchForm({
  draft,
  preview,
  error,
  blockedReason,
  isStarting,
  job,
  companyRef,
  onChange,
  onClear,
  onSubmit,
}) {
  const set = (field) => (value) => onChange((prev) => ({ ...prev, [field]: value }));
  const isLocationSkipped = !draft.location.trim() && Boolean(draft.company.trim() && draft.role.trim());
  return (
    <form id={FORM_ID} className="panel" onSubmit={onSubmit}>
      <div className="terms">
        <Field
          id="search-company"
          label="Company"
          inputRef={companyRef}
          value={draft.company}
          onChange={set('company')}
        />
        <AndOr
          label="Between company and location"
          value={draft.companyLocationOp}
          onChange={set('companyLocationOp')}
        />
        <Field id="search-location" label="Location" value={draft.location} onChange={set('location')} />
        <AndOr
          label="Between location and role"
          value={draft.locationRoleOp}
          onChange={set('locationRoleOp')}
          disabled={isLocationSkipped}
        />
        <Field id="search-role" label="Role" value={draft.role} onChange={set('role')} />
      </div>

      <div>
        {preview.hasAny ? (
          <>
            <p>
              <b>{preview.plainSummary}</b>
            </p>
            <p className="hint">
              LinkedIn will search for {preview.previewText}
              {describeFilters(preview.nativeFilters)}.
              {isLocationSkipped && ' With no location, the first And / Or joins company and role.'}
            </p>
          </>
        ) : (
          <p className="hint">
            Choose And when both must match, and Or when either one is enough. Your search will show here in words.
          </p>
        )}
      </div>

      {error && (
        <p className="say bad" role="alert">
          {error}
        </p>
      )}

      <div className="line" style={{ '--gap': '10px' }}>
        <button type="submit" className="b main" disabled={Boolean(blockedReason)}>
          {isStarting ? 'Opening the browser…' : 'Find people'}
        </button>
        {preview.hasAny && (
          <button type="button" className="b" onClick={onClear}>
            Clear
          </button>
        )}
        {blockedReason && (
          <p className="hint">
            {blockedReason} {job && <Link to={jobPage(job.type).path}>Open {jobPage(job.type).name}</Link>}
          </p>
        )}
      </div>
    </form>
  );
}
