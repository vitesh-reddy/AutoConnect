import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigationType } from 'react-router-dom';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { jobPage, liveJobLabel } from '../context/jobState.js';
import { useDialog } from '../pages/lib/useDialog.js';

export default function AppShell() {
  const {
    dbConnected,
    browserReady,
    checkingHealth,
    refreshHealth,
    dailyCount,
    historyTotal,
    reviewData,
    job,
    fetchProgress,
    sendProgress,
    syncProgress,
    needsAttention,
    dark,
    toggleTheme,
  } = useWorkbench();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const { dialogRef: drawerRef } = useDialog(mobileNavOpen, () => setMobileNavOpen(false));
  const location = useLocation();
  const navigationType = useNavigationType();

  // Back and Forward keep the position the browser restores.
  useEffect(() => {
    if (navigationType !== 'POP') window.scrollTo(0, 0);
  }, [location.pathname, navigationType]);

  const stagedCount = reviewData?.freshProfiles?.length ?? 0;
  const pct =
    dailyCount.dailySoftLimit > 0
      ? Math.min(100, Math.round((dailyCount.sentLast24h / dailyCount.dailySoftLimit) * 100))
      : 0;

  const runPage = jobPage(job?.type);
  const showFloatingJobBar = Boolean(job) && !['/activity', runPage.path].includes(location.pathname);

  const navLinkClass = ({ isActive }) =>
    `flex items-center justify-between rounded-control px-3 py-2 text-[13.5px] font-medium transition-colors ${
      isActive
        ? 'bg-surface text-ink shadow-[0_1px_2px_rgba(18,22,25,0.06)] ring-1 ring-inset ring-line'
        : 'text-quiet hover:bg-hover hover:text-ink'
    }`;

  const liveLabel = liveJobLabel(job, { fetchProgress, sendProgress, syncProgress, needsAttention });

  const SidebarContent = (
    <div className="flex h-full flex-col justify-between px-3 py-5">
      <div>
        <Link
          to="/"
          onClick={() => setMobileNavOpen(false)}
          className="mb-7 flex items-center gap-2.5 px-2.5 text-ink no-underline"
        >
          <img
            src="/favicon.svg"
            alt=""
            width="24"
            height="24"
            className="h-6 w-6 shrink-0"
          />
          <span>
            <span className="block text-[15px] font-bold leading-tight tracking-tight">AutoConnect</span>
            <span className="block text-[12px] leading-tight text-faint">Personal desk</span>
          </span>
        </Link>

        <nav aria-label="Main navigation" className="space-y-6">
          <div className="space-y-0.5">
            <p className="mb-1.5 px-3 text-[11px] font-semibold text-faint">Workflow</p>
            <NavLink to="/" end className={navLinkClass} onClick={() => setMobileNavOpen(false)}>
              <span>Search</span>
            </NavLink>
            <NavLink to="/review" className={navLinkClass} onClick={() => setMobileNavOpen(false)}>
              <span>Review</span>
              {stagedCount > 0 && (
                <span className="num text-[11px] font-semibold text-accent">{stagedCount}</span>
              )}
            </NavLink>
            <NavLink to="/activity" className={navLinkClass} onClick={() => setMobileNavOpen(false)}>
              <span>Activity</span>
              {job && (
                <span
                  className={`h-2 w-2 rounded-full ${
                    needsAttention ? 'bg-warn' : 'live-dot bg-live'
                  }`}
                  role="img"
                  aria-label="Run active"
                />
              )}
            </NavLink>
          </div>

          <div className="space-y-0.5">
            <p className="mb-1.5 px-3 text-[11px] font-semibold text-faint">Library</p>
            <NavLink to="/history" className={navLinkClass} onClick={() => setMobileNavOpen(false)}>
              <span>History</span>
              {historyTotal !== null && (
                <span className="num text-[11px] text-faint">{historyTotal}</span>
              )}
            </NavLink>
            <NavLink to="/connections" className={navLinkClass} onClick={() => setMobileNavOpen(false)}>
              <span>Connections</span>
              {job?.type === 'sync' && (
                <span
                  className={`h-2 w-2 rounded-full ${needsAttention ? 'bg-warn' : 'live-dot bg-live'}`}
                  role="img"
                  aria-label="Sync running"
                />
              )}
            </NavLink>
            <NavLink to="/guide" className={navLinkClass} onClick={() => setMobileNavOpen(false)}>
              <span>Guide</span>
            </NavLink>
          </div>
        </nav>
      </div>

      <div className="mt-8 space-y-4 border-t border-line pt-4 px-2">
        <div>
          <div className="mb-1.5 flex items-baseline justify-between text-[12px]">
            <span className="text-quiet">24h invites</span>
            <span className="num font-semibold text-ink">
              {dailyCount.sentLast24h} / {dailyCount.dailySoftLimit}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
            <div
              className={`h-full rounded-full transition-[width] duration-300 ${
                pct >= 100 ? 'bg-warn' : 'bg-accent'
              }`}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        <div className="space-y-1.5 text-[12px]">
          <div className="flex items-center justify-between">
            <span className="text-faint">Database</span>
            <span className={`font-medium ${dbConnected ? 'text-ok' : 'text-danger'}`}>
              {dbConnected ? 'Connected' : 'Offline'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-faint">Browser</span>
            <span className={`font-medium ${browserReady ? 'text-ok' : 'text-warn'}`}>
              {browserReady ? 'Ready' : 'Missing'}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          className="flex w-full cursor-pointer items-center justify-between rounded-control border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-quiet transition-colors hover:border-edge hover:text-ink"
          aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          <span>Theme</span>
          <span className="text-ink">{dark ? 'Dark' : 'Light'}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-page text-ink">
      {/* Desktop Sidebar Rail */}
      <aside className="sticky top-0 hidden h-screen w-[228px] shrink-0 border-r border-line bg-rail md:block">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/35"
            aria-hidden="true"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            className="relative z-10 h-full w-[248px] overflow-y-auto border-r border-line bg-rail"
          >
            {SidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Region */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile Top Bar */}
        <header className="sticky top-0 z-30 flex h-12 items-center justify-between border-b border-line bg-rail px-4 md:hidden">
          <button
            type="button"
            aria-expanded={mobileNavOpen}
            onClick={() => setMobileNavOpen(true)}
            className="cursor-pointer rounded-control border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink"
          >
            Menu
          </button>
          <span className="text-sm font-bold tracking-tight">AutoConnect</span>
          <span className="num text-xs text-faint">
            {dailyCount.sentLast24h}/{dailyCount.dailySoftLimit}
          </span>
        </header>

        {/* System Guard Banners */}
        {!dbConnected && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-[var(--danger-soft)] px-6 py-2.5 text-[13px] font-medium text-danger"
          >
            <span>
              Database is offline. Check your connection settings and restart the server.
            </span>
            <button
              type="button"
              disabled={checkingHealth}
              onClick={refreshHealth}
              className="cursor-pointer rounded-control border border-danger/35 bg-surface px-2.5 py-1 text-[12px] font-semibold text-danger hover:bg-hover disabled:opacity-50"
            >
              {checkingHealth ? 'Checking…' : 'Retry'}
            </button>
          </div>
        )}

        {browserReady === false && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-[var(--warn-soft)] px-6 py-2.5 text-[13px] font-medium text-warn"
          >
            <span>
              Chrome browser is not installed yet. Run <code>npm run ensure:browser</code> in the project folder, then retry.
            </span>
            <button
              type="button"
              disabled={checkingHealth}
              onClick={refreshHealth}
              className="cursor-pointer rounded-control border border-warn/35 bg-surface px-2.5 py-1 text-[12px] font-semibold text-warn hover:bg-hover disabled:opacity-50"
            >
              {checkingHealth ? 'Checking…' : 'Retry'}
            </button>
          </div>
        )}

        {/* Slim active-run strip when browsing other routes */}
        {showFloatingJobBar && (
          <Link
            to={runPage.path}
            className={`flex items-center justify-between border-b border-line px-6 py-2 text-[13px] no-underline transition-colors ${
              needsAttention
                ? 'bg-[var(--warn-soft)] text-warn hover:brightness-95'
                : 'bg-accent-soft text-accent hover:brightness-95'
            }`}
          >
            <span className="flex items-center gap-2 font-medium">
              <span
                className={`h-2 w-2 rounded-full ${needsAttention ? 'bg-warn' : 'live-dot bg-live'}`}
              />
              {liveLabel}
            </span>
            <span className="text-[12px] font-semibold underline underline-offset-2">
              Open {runPage.name}
            </span>
          </Link>
        )}

        <main className="min-w-0 flex-1">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
