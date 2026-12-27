import { withCurrentOption } from '../../lib/historyQuery.js';
import Select from '../ui/Select.jsx';

const ANY = '';
const NONE = '__none__';

const choices = (list) => list.map(({ id, label }) => ({ value: id, label }));

const facetChoices = (options, value) =>
  withCurrentOption(options, value).map((option) => ({
    value: option.value,
    label: option.count === null ? option.value : `${option.value} (${option.count})`,
  }));

function companyChoices({ companies, blankCompanyCount }, chosen) {
  const canBeBlank = blankCompanyCount > 0 || chosen === NONE;
  return [
    { value: ANY, label: 'All companies' },
    ...facetChoices(companies, chosen),
    ...(canBeBlank ? [{ value: NONE, label: `No company (${blankCompanyCount})` }] : []),
  ];
}

const locationChoices = ({ locations, blankLocationCount }, chosen) => [
  { value: ANY, label: 'All locations' },
  ...facetChoices(locations, chosen),
  { value: NONE, label: `No location${blankLocationCount >= 0 ? ` (${blankLocationCount})` : ''}` },
];

/** Who the list shows, in what order and in what groups. `onChange` gets the changed part of the URL. */
export default function HistoryFilters({ statuses, counts, facets, ranges, sorts, views, chosen, onChange, search }) {
  const change = (key) => (value) => onChange({ [key]: value, page: 1 });
  return (
    <div className="sift">
      <div className="kinds six" role="group" aria-label="Status">
        {statuses.map(({ id, label }) => (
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
          options={choices(ranges)}
          onChange={change('range')}
        />
        <Select label="Order" value={chosen.sort} options={choices(sorts)} onChange={change('sort')} />
      </div>
      {/* One click where there is room for buttons, a list where there is not. Only one of them is ever shown. */}
      <div className="choice views" role="group" aria-label="Group people">
        {views.map(({ id, button }) => (
          <button key={id} type="button" aria-pressed={id === chosen.view} onClick={() => onChange({ view: id })}>
            {button}
          </button>
        ))}
      </div>
      <Select
        className="views-list"
        label="Group people"
        value={chosen.view}
        options={choices(views)}
        onChange={(view) => onChange({ view })}
      />
    </div>
  );
}
