import { Link, NavLink, useOutletContext } from 'react-router-dom';
import TryReview from '../components/TryReview.jsx';
import { jobPage } from '../context/jobState.js';
import { hasStagedRows } from '../context/stagedQueue.js';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { PAGES } from '../utils/pages.js';
import { countOf } from './lib/runView.js';

const STEPS = [
  {
    path: '/search',
    name: 'Search',
    text: 'Fill in a company, a location, a role, or a mix of them. AutoConnect opens LinkedIn and collects the people it finds.',
  },
  {
    path: '/review',
    name: 'Review',
    text: 'Go down the list and choose Send, Later or Skip for each person. People you invited before are left out.',
  },
  {
    path: '/activity',
    name: 'Activity',
    text: 'Watch the invites go out one by one, with a pause after each. Stop whenever you like.',
  },
  {
    path: '/connections',
    name: 'Connections',
    text: 'Check LinkedIn later to see who accepted, and who has not answered yet.',
  },
];

/** What to do next: follow the run, finish the list, or start a search. */
function nextStep({ job, reviewData }) {
  if (job) {
    const { path, name } = jobPage(job.type);
    return { path, label: `Open ${name}`, why: 'LinkedIn is open and a run is going on.' };
  }
  if (hasStagedRows(reviewData)) {
    const count = reviewData.freshProfiles?.length || 0;
    return {
      path: '/review',
      label: 'Continue review',
      why:
        count > 0
          ? `${countOf(count, 'person is', 'people are')} waiting for your choice.`
          : 'Your last search is still open.',
    };
  }
  return { path: '/search', label: 'Find people' };
}

export default function LandingPage() {
  const workbench = useWorkbench();
  const { isMenuOpen, openMenu } = useOutletContext();
  const { dailyCount, isCountKnown, dark, toggleTheme, runConfig } = workbench;
  const next = nextStep(workbench);
  const other =
    next.path === '/search' ? { path: '/guide', label: 'Read the guide' } : { path: '/search', label: 'Find people' };

  return (
    <>
      <div className="hero">
        <header>
          <button type="button" className="b small only-small" aria-expanded={isMenuOpen} onClick={openMenu}>
            Menu
          </button>
          <span className="brand">AutoConnect</span>
          <nav aria-label="Main navigation">
            {PAGES.map(({ path, name }) => (
              <NavLink key={path} to={path}>
                {name}
              </NavLink>
            ))}
          </nav>
          <button type="button" className="b small only-wide" onClick={toggleTheme}>
            {dark ? 'Use light theme' : 'Use dark theme'}
          </button>
        </header>
        <div className="pitch">
          <div>
            <h1>You choose who to invite. AutoConnect does the clicking.</h1>
            <p className="lead">
              Find people on LinkedIn by company, location and role. Mark the ones you want to know, and their invites
              go out one at a time in a browser window you can watch.
            </p>
            <div className="line">
              <Link className="b main big" to={next.path}>
                {next.label}
              </Link>
              <Link className="b big" to={other.path}>
                {other.label}
              </Link>
            </div>
            <p className="now">
              {next.why}{' '}
              {isCountKnown
                ? `${dailyCount.sentLast24h} of ${dailyCount.dailySoftLimit} invites sent in the last 24 hours.`
                : 'Counting the invites of the last 24 hours…'}
            </p>
          </div>
          <TryReview wait={`${runConfig.minDelaySec} to ${runConfig.maxDelaySec} seconds`} />
        </div>
      </div>

      <section className="part" aria-labelledby="steps-title">
        <h2 id="steps-title">From a search to a connection</h2>
        <ol className="steps" role="list">
          {STEPS.map(({ path, name, text }, i) => (
            <li key={path}>
              <b aria-hidden="true">{i + 1}</b>
              <h3>{name}</h3>
              <p>{text}</p>
              <Link className="b" to={path}>
                Open {name}
              </Link>
            </li>
          ))}
        </ol>
      </section>

      <section className="part sides" aria-labelledby="yours-title">
        <h2 id="yours-title">You stay in charge</h2>
        <dl>
          <div>
            <dt>Nothing goes out by itself</dt>
            <dd>
              Review shows you everyone first. Invites go out only when you press Send, and only to the people you left
              on Send.
            </dd>
          </div>
          <div>
            <dt>Only invites</dt>
            <dd>No messages, no notes and no withdrawn invites. Checking who accepted only reads LinkedIn.</dd>
          </div>
          <div>
            <dt>A daily limit you set</dt>
            <dd>
              The app asks you before it goes over {countOf(dailyCount.dailySoftLimit, 'invite')} in 24 hours. LinkedIn
              does not allow automated tools and can restrict an account, so keep the number low.
            </dd>
          </div>
          <div>
            <dt>Every person is remembered</dt>
            <dd>History shows who you invited, saved or skipped, so nobody is invited twice.</dd>
          </div>
        </dl>
      </section>

      <section className="part last">
        <h2>Who do you want to meet next?</h2>
        <Link className="b main big" to={next.path}>
          {next.label}
        </Link>
      </section>
    </>
  );
}
