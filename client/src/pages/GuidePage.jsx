import { Link } from 'react-router-dom';
import WorkPage from '../components/layout/WorkPage.jsx';

/** Words for one status, with the same label the lists use. */
function Meaning({ look = '', name, children }) {
  return (
    <div>
      <dt>
        <span className={`chip ${look}`}>{name}</span>
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

const SECTIONS = [
  {
    id: 'find',
    title: 'Find people',
    body: (
      <>
        <p>
          On <Link to="/search">Search</Link>, fill in a company, a location, a role, or any mix of them. Then press
          Find people. AutoConnect opens LinkedIn in its own window, reads the results and puts new people in Review.
          Nothing is sent.
        </p>
        <dl>
          <div>
            <dt>And, Or</dt>
            <dd>
              Google <b>and</b> Hyderabad finds people who match both. Google <b>or</b> Hyderabad finds people who match
              either one.
            </dd>
          </div>
          <div>
            <dt>People to find</dt>
            <dd>The most people one search reads. It ends earlier when LinkedIn has no more results.</dd>
          </div>
          <div>
            <dt>Wait between invites</dt>
            <dd>After each invite, AutoConnect waits a random time between these two numbers.</dd>
          </div>
          <div>
            <dt>Daily invite limit</dt>
            <dd>AutoConnect asks you before it sends more than this many invites in 24 hours.</dd>
          </div>
        </dl>
      </>
    ),
  },
  {
    id: 'choose',
    title: 'Choose who to invite',
    body: (
      <>
        <p>
          Everyone in <Link to="/review">Review</Link> starts on Send. Change the people you do not want to invite now,
          then press Send at the bottom. Save keeps your Later and Skip choices without sending anything.
        </p>
        <dl>
          <div>
            <dt>Send</dt>
            <dd>This person gets an invite when you press Send.</dd>
          </div>
          <div>
            <dt>Later</dt>
            <dd>Kept in History, so you can invite them another day.</dd>
          </div>
          <div>
            <dt>Skip</dt>
            <dd>Not suggested again, unless you choose to show skipped people. You can note a reason.</dd>
          </div>
        </dl>
      </>
    ),
  },
  {
    id: 'send',
    title: 'Send the invites',
    body: (
      <>
        <p>
          AutoConnect opens each profile in the LinkedIn window and sends an invite without a note, one person at a
          time. You can use the other pages while it works. <Link to="/activity">Activity</Link> shows how far it is.
        </p>
        <p>
          <b>If LinkedIn asks you to sign in or to confirm it is you,</b> the run pauses. Do what LinkedIn asks in its
          window, then press Resume here. AutoConnect never asks for your password.
        </p>
        <p>
          <b>To end a run early,</b> press Stop run. Invites that already went out stay sent. Everyone else stays as
          they were.
        </p>
      </>
    ),
  },
  {
    id: 'accepted',
    title: 'See who accepted',
    body: (
      <>
        <p>
          <Link to="/connections">Connections</Link> lists everyone you invited from this app. Sync now reads your Sent
          invitations and Connections pages on LinkedIn and updates each person. It never sends, accepts or withdraws
          anything. LinkedIn has to be set to English.
        </p>
        <dl>
          <Meaning look="accepted" name="Accepted">
            This person is in your connections.
          </Meaning>
          <Meaning look="sent" name="Still pending">
            Your invite is waiting for an answer.
          </Meaning>
          <Meaning name="No longer pending">
            The invite is gone and you are not connected. It may have been turned down or withdrawn, or it expired.
            LinkedIn does not say which.
          </Meaning>
          <Meaning name="Not checked yet">No sync has found an answer for this person so far.</Meaning>
        </dl>
      </>
    ),
  },
  {
    id: 'history',
    title: 'Come back to people',
    body: (
      <>
        <p>
          <Link to="/history">History</Link> keeps everyone you decided on. Filter it by status, date, company or
          location, and select several people to change them together.
        </p>
        <dl>
          <Meaning look="sent" name="Sent">
            The invite went out, or LinkedIn showed one was already waiting.
          </Meaning>
          <Meaning look="accepted" name="Accepted">
            You are connected.
          </Meaning>
          <Meaning look="later" name="Later">
            Saved for another day. Send invite sends it now.
          </Meaning>
          <Meaning name="Skipped">
            Not suggested again. Undo skip removes the record, so a search can find this person as new.
          </Meaning>
          <Meaning look="failed" name="Failed">
            The invite did not go out. The reason is next to the name. Retry invite tries again.
          </Meaning>
        </dl>
      </>
    ),
  },
  {
    id: 'safe',
    title: 'Keep your account safe',
    body: (
      <>
        <p>
          LinkedIn&apos;s terms do not allow automation it has not approved. That covers sending invites, searching and
          syncing with this app, so there is always some risk to your account.
        </p>
        <ul>
          <li>Send a modest number of invites a day, and keep the wait at 15 to 45 seconds or longer.</li>
          <li>Sync only when you want to know who accepted.</li>
          <li>Stop for a while if LinkedIn shows you a warning.</li>
        </ul>
        <p>
          LinkedIn also has a weekly invitation limit. When you reach it, the run stops by itself, and everyone invited
          so far stays in History.
        </p>
      </>
    ),
  },
  {
    id: 'questions',
    title: 'Common questions',
    body: (
      <dl className="asked-often">
        <div>
          <dt>What happens if I refresh or close this page during a run?</dt>
          <dd>The run carries on. Open the page again and it shows where the run is.</dd>
        </div>
        <div>
          <dt>Why did an invite fail with &ldquo;Email verification required&rdquo;?</dt>
          <dd>
            This person only accepts invites from people who know their email address. AutoConnect goes on to the next
            person.
          </dd>
        </div>
        <div>
          <dt>Why did a search find fewer new people than I asked for?</dt>
          <dd>
            LinkedIn had no more results, or some of the people it showed were ones you already invited, saved or
            skipped. Try a wider location or role.
          </dd>
        </div>
        <div>
          <dt>Why can&apos;t I add a note to an invite?</dt>
          <dd>
            LinkedIn limits how many personal notes a free account can send each month, so invites go out without one.
          </dd>
        </div>
      </dl>
    ),
  },
];

export default function GuidePage() {
  return (
    <WorkPage>
      <div className="head">
        <h1>Guide</h1>
        <p className="sub">How to find people, invite them and see who accepted.</p>
      </div>
      <div className="guide">
        <nav aria-label="On this page">
          {SECTIONS.map(({ id, title }) => (
            <a key={id} href={`#${id}`}>
              {title}
            </a>
          ))}
        </nav>
        <div>
          {SECTIONS.map(({ id, title, body }) => (
            <section key={id} id={id} aria-labelledby={`${id}-title`}>
              <h2 id={`${id}-title`}>{title}</h2>
              <div>{body}</div>
            </section>
          ))}
        </div>
      </div>
    </WorkPage>
  );
}
