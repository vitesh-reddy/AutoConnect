import { DATE_RANGES, NO_VALUE, SORTS, STATUSES, VIEWS, withCurrentOption } from '../../lib/historyQuery.js';
import Select from '../ui/Select.jsx';

const ANY = '';

const choices = (list) => list.map(({ id, label }) => ({ value: id, label }));

const facetChoices = (options, value) =>
  withCurrentOption(options, value).map((option) => ({
    value: option.value,
    label: option.count === null ? option.value : `${option.value} (${option.count})`,
  }));

function companyChoices({ companies, blankCompanyCount }, chosen) {
  const canBeBlank = blankCompanyCount > 0 || chosen === NO_VALUE;
  return [
    { value: ANY, label: 'All companies' },
    ...facetChoices(companies, chosen),
    ...(canBeBlank ? [{ value: NO_VALUE, label: `No company (${blankCompanyCount})` }] : []),
  ];
}

const locationChoices = ({ locations, blankLocationCount }, chosen) => [
  { value: ANY, label: 'All locations' },
  ...facetChoices(locations, chosen),
  { value: NO_VALUE, label: `No location${blankLocationCount >= 0 ? ` (${blankLocationCount})` : ''}` },
];

/** `chosen` is what the address says, and `onChange` gets the part of it that changes. */
export default function HistoryFilters({ counts, facets, chosen, onChange, search }) {
  const change = (key) => (value) => onChange({ [key]: value, page: 1 });
  return (
    <div className="sift">
      <div className="kinds six" role="group" aria-label="Status">
        {STATUSES.map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={id === chosen.status} onClick={() => change('status')(id)}>
            {label} <span>{counts?.[id] ?? '–'}</span>
          </button>
        ))}
      </div>
      {search}
      <div className="selects">
        <Select
          label="Company"
          value={chosen.company}
          isFilter={Boolean(chosen.company)}
          options={companyChoices(facets, chosen.company)}
          onChange={change('company')}
        />
        <Select
          label="Location"
          value={chosen.location}
          isFilter={Boolean(chosen.location)}
          options={locationChoices(facets, chosen.location)}
          onChange={change('location')}
        />
        <Select
          label="Date"
          value={chosen.range}
          isFilter={chosen.range !== 'all'}
          options={choices(DATE_RANGES)}
          onChange={change('range')}
        />
        <Select label="Order" value={chosen.sort} options={choices(SORTS)} onChange={change('sort')} />
      </div>
      {/* One click where there is room for buttons, a list where there is not. Only one of them is ever shown. */}
      <div className="choice views" role="group" aria-label="Group people">
        {VIEWS.map(({ id, button }) => (
          <button key={id} type="button" aria-pressed={id === chosen.view} onClick={() => onChange({ view: id })}>
            {button}
          </button>
        ))}
      </div>
      <Select
        className="views-list"
        label="Group people"
        value={chosen.view}
        options={choices(VIEWS)}
        onChange={(view) => onChange({ view })}
      />
    </div>
  );
}
