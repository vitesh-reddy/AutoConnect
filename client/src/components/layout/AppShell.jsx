import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigationType } from 'react-router-dom';
import { useWorkbench } from '../../context/WorkbenchContext.jsx';
import { useSmallScreenDialog } from '../../hooks/useDialog.js';
import { useHeightVariable } from '../../hooks/useHeightVariable.js';
import { useFocusKeeper, useTitleFocus } from '../../hooks/usePageFocus.js';
import { useSecondClickGuard } from '../../hooks/useSecondClickGuard.js';
import { jobPage } from '../../lib/jobState.js';
import { PAGE_GROUPS, PAGES } from '../../lib/pages.js';
import RunDock from '../run/RunDock.jsx';

function PageLinks({ onNavigate }) {
  const { reviewData, historyTotal, job, needsAttention } = useWorkbench();
  const runPath = job && jobPage(job.type).path;
  const counts = { '/review': reviewData?.freshProfiles?.length || null, '/history': historyTotal };
  return PAGE_GROUPS.map(({ title, pages }) => (
    <div className="group" key={title}>
      <p>{title}</p>
      {pages.map(({ path, name }) => (
        <NavLink key={path} to={path} onClick={onNavigate}>
          <span>{name}</span>
          {(counts[path] ?? null) !== null && <span className="count">{counts[path]}</span>}
          {path === runPath && (
            <span className={`on-air ${needsAttention ? 'need' : ''}`}>{needsAttention ? 'Paused' : 'Running'}</span>
          )}
        </NavLink>
      ))}
    </div>
  ));
}

function SystemStatus() {
  const { dbConnected, browserReady, isHealthKnown, dailyCount, isCountKnown, dark, toggleTheme } = useWorkbench();
  const { sentLast24h: used, dailySoftLimit: limit } = dailyCount;
  return (
    <div className="facts">
      <p>
        <span>Invites in 24 hours</span>
        <b>{isCountKnown ? `${used} of ${limit}` : '…'}</b>
      </p>
      <div className="used" aria-hidden="true">
        <i style={{ width: `${Math.min(100, (used / (limit || 1)) * 100)}%` }} />
      </div>
      <p>
        <span>Database</span>
        <b className={dbConnected ? '' : 'bad'}>
          {!isHealthKnown ? 'Checking…' : dbConnected ? 'Connected' : 'Not connected'}
        </b>
      </p>
      <p>
        <span>Browser</span>
        <b className={browserReady ? '' : 'bad'}>
          {!isHealthKnown ? 'Checking…' : browserReady ? 'Ready' : 'Not installed'}
        </b>
      </p>
      <button type="button" className="b small" onClick={toggleTheme}>
        {dark ? 'Use light theme' : 'Use dark theme'}
      </button>
    </div>
  );
}

function ProblemBar({ children }) {
  const { checkingHealth, refreshHealth } = useWorkbench();
  return (
    <section className="dock need" role="alert">
      <p>{children}</p>
      <div className="acts">
        <button type="button" className="b main" onClick={refreshHealth}>
          {checkingHealth ? 'Checking…' : 'Try again'}
        </button>
      </div>
    </section>
  );
}

export default function AppShell() {
  const { dbConnected, browserReady, dailyCount, isCountKnown } = useWorkbench();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [barSlot, setBarSlot] = useState(null); // Where the open page puts its own bar, above the run.
  const { dialogRef: menuRef } = useSmallScreenDialog(isMenuOpen, () => setIsMenuOpen(false));
  const openMenu = () => setIsMenuOpen(true);
  const { pathname } = useLocation();
  const isLanding = pathname === '/'; // The landing page has a head of its own, and no sidebar.
  const navigationType = useNavigationType();

  // Back and Forward keep the position the browser restores.
  useEffect(() => {
    if (navigationType !== 'POP') window.scrollTo(0, 0);
  }, [pathname, navigationType]);
  useTitleFocus(pathname);
  useFocusKeeper();
  useSecondClickGuard();

  useEffect(() => {
    const page = PAGES.find(({ path }) => path === pathname);
    document.title = page ? `${page.name} - AutoConnect` : 'AutoConnect';
  }, [pathname]);

  const bottomRef = useRef(null);
  useHeightVariable(bottomRef, '--bottom');

  return (
    <div className={`app desk ${isLanding ? 'front' : ''}`}>
      {!isLanding && (
        <aside className="side">
          <Link className="brand" to="/">
            AutoConnect
          </Link>
          <nav aria-label="Main navigation">
            <PageLinks />
          </nav>
          <SystemStatus />
        </aside>
      )}

      {isMenuOpen && (
        <>
          <div className="veil" onMouseDown={() => setIsMenuOpen(false)} />
          <div ref={menuRef} className="side menu" role="dialog" aria-modal="true" aria-label="Menu">
            <button type="button" className="b" onClick={() => setIsMenuOpen(false)}>
              Close
            </button>
            <nav aria-label="All pages">
              <PageLinks onNavigate={() => setIsMenuOpen(false)} />
            </nav>
            <SystemStatus />
          </div>
        </>
      )}

      <div className="main">
        {!isLanding && (
          <header className="top">
            <button type="button" className="b" aria-expanded={isMenuOpen} onClick={openMenu}>
              Menu
            </button>
            <Link className="brand" to="/">
              AutoConnect
            </Link>
            <span className="usage">
              {isCountKnown && `${dailyCount.sentLast24h} of ${dailyCount.dailySoftLimit} invites`}
            </span>
          </header>
        )}

        <main>
          <Outlet context={{ barSlot, isMenuOpen, openMenu }} />
        </main>

        <div className="bottom" ref={bottomRef}>
          <div ref={setBarSlot} />
          <RunDock />
          {!dbConnected && (
            <ProblemBar>
              <b>The database is not connected.</b> Check your internet connection. Nothing can be saved or sent until
              it is back.
            </ProblemBar>
          )}
          {browserReady === false && (
            <ProblemBar>
              <b>The browser for LinkedIn is not installed.</b> Run <code>npm run ensure:browser</code> in the project
              folder, then try again.
            </ProblemBar>
          )}
        </div>
      </div>
    </div>
  );
}
