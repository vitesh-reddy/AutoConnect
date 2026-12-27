import { Link } from 'react-router-dom';
import { countOf } from '../../lib/format.js';
import Empty from '../ui/Empty.jsx';

const NOBODY = {
  all: 'Nobody here',
  send: 'Nobody is set to Send',
  later: 'Nobody is set to Later',
  skip: 'Nobody is set to Skip',
};

const FindPeople = () => (
  <Link className="b main" to="/search">
    Find people
  </Link>
);

export const NothingToReview = () => (
  <Empty title="Nobody to review yet" text="Find people first. They wait here until you decide who to invite.">
    <FindPeople />
  </Empty>
);

/** Why the list is empty: the search found nobody new, or a filter hides everyone. `total` counts without filters. */
export default function ReviewEmpty({ total, hasEarlierPeople, searchText, filter, onShowAll }) {
  if (total > 0) {
    return (
      <Empty
        title={searchText ? `Nobody matches “${searchText}”` : NOBODY[filter]}
        text={`${countOf(total, 'person is', 'people are')} in this list.`}
      >
        <button type="button" className="b main" onClick={onShowAll}>
          Show everyone
        </button>
      </Empty>
    );
  }
  if (hasEarlierPeople) {
    return (
      <Empty
        title="Nobody new this time"
        text="Tick the boxes above to decide again on people you saved for later or skipped."
      />
    );
  }
  return (
    <Empty title="Nobody new this time" text="You already invited everyone this search found.">
      <FindPeople />
    </Empty>
  );
}
