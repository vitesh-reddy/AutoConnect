import { useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation, useNavigationType } from 'react-router-dom';
import { useWorkbench } from '../../context/WorkbenchContext.jsx';
import { useSmallScreenDialog } from '../../hooks/useDialog.js';
import { useHeightVariable } from '../../hooks/useHeightVariable.js';
import { useFocusKeeper, useTitleFocus } from '../../hooks/usePageFocus.js';
import { useSecondClickGuard } from '../../hooks/useSecondClickGuard.js';
import { PAGES } from '../../lib/pages.js';
import RunDock from '../run/RunDock.jsx';
import PageLinks from './PageLinks.jsx';
import SystemStatus from './SystemStatus.jsx';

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
  const isLanding = pathname === '/'; // It has a header of its own, and no sidebar.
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
