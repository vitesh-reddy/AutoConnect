import { STATE_LABEL, acceptedText } from '../../lib/connections.js';
import { formatDate } from '../../lib/format.js';
import { Place, Who } from '../people/Person.jsx';
import ProfileAvatar from '../people/ProfileAvatar.jsx';

const STATE_LOOK = { accepted: 'accepted', pending: 'sent' };

export default function InvitedPerson({ item }) {
  const accepted = acceptedText(item);
  return (
    <li>
      <ProfileAvatar name={item.name} src={item.avatarUrl} />
      <Who person={item} />
      <Place person={item} />
      <div className="state">
        <span className={`chip ${STATE_LOOK[item.state] ?? ''}`}>
          {STATE_LABEL[item.state] ?? STATE_LABEL.unchecked}
        </span>{' '}
        {accepted && <span className="when">{accepted}</span>}
      </div>
      <div className="why">
        <p>{item.sentAt ? `Invited ${formatDate(item.sentAt)}` : 'Invite date not known'}</p>
      </div>
    </li>
  );
}
