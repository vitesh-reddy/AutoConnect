import { Link } from 'react-router-dom';

const SECTIONS = [
  { id: 'overview', label: 'How it works' },
  { id: 'setup', label: 'First-time setup' },
  { id: 'workflow', label: 'Daily workflow' },
  { id: 'statuses', label: 'Statuses' },
  { id: 'syncing', label: 'Syncing connections' },
  { id: 'safety', label: 'Safety notes' },
  { id: 'faq', label: 'Troubleshooting' },
];

export default function GuidePage() {
  return (
    <div className="mx-auto max-w-5xl px-6 py-8 lg:px-10 lg:py-10">
      <div className="grid gap-12 lg:grid-cols-[minmax(0,680px)_180px]">
        <article className="min-w-0 space-y-12">
          <header id="overview" className="border-b border-line pb-7">
            <h1 className="text-[28px] font-bold tracking-tight text-ink">
              First-time guide
            </h1>
            <p className="mt-3 text-[15px] leading-relaxed text-quiet">
              AutoConnect is a personal desktop desk for finding relevant people on LinkedIn, reviewing each profile before anything happens, and sending blank connection requests at a calm pace while tracking every decision in MongoDB Atlas.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link
                to="/"
                className="inline-flex h-9 items-center rounded-control bg-accent px-4 text-[13px] font-semibold text-on-accent no-underline hover:bg-accent-hover"
              >
                Start a search
              </Link>
              <Link
                to="/history"
                className="inline-flex h-9 items-center rounded-control border border-line-strong bg-surface px-4 text-[13px] font-medium text-ink no-underline hover:bg-hover"
              >
                Open History
              </Link>
            </div>
          </header>

          <section id="setup" className="space-y-6">
            <h2 className="text-[19px] font-bold tracking-tight text-ink">First-time setup</h2>
            <ol className="space-y-5 text-[14px] leading-relaxed text-quiet">
              <li>
                <p className="font-semibold text-ink">1. Install</p>
                <p className="mt-0.5">
                  With Node.js 20 or newer, run <code>npm run install:all</code> in the project folder. It also downloads the Playwright Chromium browser that AutoConnect drives, which other pages call Chrome.
                </p>
              </li>
              <li>
                <p className="font-semibold text-ink">2. Connect the database</p>
                <p className="mt-0.5">
                  Copy <code>.env.example</code> to <code>.env</code> and set <code>MONGODB_URI</code> to your MongoDB Atlas connection string. Allow your IP address under Network Access in Atlas.
                </p>
              </li>
              <li>
                <p className="font-semibold text-ink">3. Start the app</p>
                <p className="mt-0.5">
                  Run <code>npm start</code>, then open <code>http://127.0.0.1:4000</code> (or the <code>PORT</code> you set in <code>.env</code>).
                </p>
              </li>
              <li>
                <p className="font-semibold text-ink">4. Sign in to LinkedIn once</p>
                <p className="mt-0.5">
                  Your first search opens a Chromium window and pauses. Sign in there, including any 2FA or CAPTCHA, then click Resume on Activity. AutoConnect never asks for your LinkedIn password. The session stays on this computer in <code>./playwright-profile</code>, so you only repeat this when LinkedIn signs you out.
                </p>
              </li>
            </ol>
          </section>

          <section id="workflow" className="space-y-6 border-t border-line pt-10">
            <h2 className="text-[19px] font-bold tracking-tight text-ink">Daily workflow</h2>
            <ol className="space-y-5 text-[14px] leading-relaxed text-quiet">
              <li>
                <p className="font-semibold text-ink">1. Check Database and Browser in the sidebar</p>
                <p className="mt-0.5">
                  Both rows at the bottom left should read Connected and Ready. The 24h bar tracks how many invitations were sent in the last 24 hours against your soft warning limit (default 60). Going over it asks you to confirm; it never blocks you.
                </p>
              </li>
              <li>
                <p className="font-semibold text-ink">2. Search read-only on Search (/)</p>
                <p className="mt-0.5">
                  Fill any combination of Company, Location, or Role / Title, and flip the AND / OR switch between fields. Watch the live query preview update immediately: <code>"Google" AND "Hyderabad"</code> returns only people matching both, while <code>"Google" OR "Hyderabad"</code> returns either. Press Enter or click Fetch profiles.
                </p>
              </li>
              <li>
                <p className="font-semibold text-ink">3. Decide every person on Review (/review)</p>
                <p className="mt-0.5">
                  Anyone already invited is hidden automatically. Every fresh row defaults to <strong>Send</strong>. Switch exceptions to <strong>Later</strong> (saves to History → Later for another day) or <strong>Skip</strong> (hides the person from future searches, with an optional reason). Later and Skip choices are stored when you click Save or Send.
                </p>
              </li>
              <li>
                <p className="font-semibold text-ink">4. Monitor safely on Activity (/activity)</p>
                <p className="mt-0.5">
                  Clicking Send opens each profile one by one in Chromium, sends a blank invite (no note cap hit), saves the outcome straight to MongoDB Atlas, and waits a random pause (15–45s unless you change it on Search) before the next profile. You can browse History or Guide mid-run without interrupting it. Stop run ends the batch and leaves anyone not reached yet as they were.
                </p>
              </li>
            </ol>
          </section>

          <section id="statuses" className="space-y-4 border-t border-line pt-10">
            <h2 className="text-[19px] font-bold tracking-tight text-ink">Statuses explained</h2>
            <dl className="divide-y divide-line border-y border-line text-[13.5px]">
              {[
                ['Sent', 'Blank invitation sent (or already pending on LinkedIn). Hidden from future searches.'],
                ['Later', 'Saved for a future session. Send individually or in bulk from History → Later.'],
                ['Skipped', 'Hidden from future results with an optional note; Review can still show them on request. Un-skip in History removes the record, so the person counts as new again.'],
                ['Failed', 'Could not send (for example, email verification required). Retry from History → Failed.'],
                ['Accepted', 'Already a 1st-degree connection, found while sending or by a sync on the Connections page.'],
              ].map(([term, desc]) => (
                <div key={term} className="grid gap-1 py-3 sm:grid-cols-[120px_1fr] sm:gap-4">
                  <dt className="font-semibold text-ink">{term}</dt>
                  <dd className="text-quiet">{desc}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section id="syncing" className="space-y-3 border-t border-line pt-10">
            <h2 className="text-[19px] font-bold tracking-tight text-ink">Syncing connections</h2>
            <p className="text-[14px] leading-relaxed text-quiet">
              <Link to="/connections" className="font-medium text-accent hover:underline">Connections</Link>{' '}
              lists everyone this app invited. Click Sync now to find out who accepted. The app opens LinkedIn in its own browser window, reads your Sent invitations page and then your Connections page, and changes nothing there. It never accepts, withdraws or sends anything during a sync.
            </p>
            <ul className="list-disc space-y-2 pl-5 text-[14px] leading-relaxed text-quiet">
              <li><strong className="font-semibold text-ink">Accepted:</strong> the person is in your Connections. The date is the one LinkedIn shows, when it shows one.</li>
              <li><strong className="font-semibold text-ink">Still pending:</strong> your invitation is still in your Sent list.</li>
              <li><strong className="font-semibold text-ink">No longer pending:</strong> the person is on neither page. They may have declined, or the invitation was withdrawn or expired. LinkedIn does not say which.</li>
              <li><strong className="font-semibold text-ink">Not checked yet:</strong> no sync has found an answer for this person so far.</li>
            </ul>
            <p className="text-[14px] leading-relaxed text-quiet">
              A sync reads your newest connections first and stops once it has gone back far enough, so it can read fewer connections than you have. You can stop it at any time, and what it has found by then is saved. LinkedIn has to be set to English.
            </p>
            <p className="text-[14px] leading-relaxed text-quiet">
              LinkedIn&apos;s terms prohibit automation it has not approved, and that includes reading pages this way. A sync is slow and read-only, but it is not risk-free. Run it only when you need it, and stop if LinkedIn shows a warning.
            </p>
          </section>

          <section id="safety" className="space-y-3 border-t border-line pt-10">
            <h2 className="text-[19px] font-bold tracking-tight text-ink">Safety notes</h2>
            <ul className="list-disc space-y-2 pl-5 text-[14px] leading-relaxed text-quiet">
              <li>LinkedIn&apos;s Terms of Service disallow automated outreach. Keep daily batches modest, use realistic delays (15–45s or higher), and stop if LinkedIn shows a warning.</li>
              <li>Sending blank invites avoids the monthly cap on personalized notes for free accounts.</li>
              <li>If LinkedIn displays a weekly invitation limit dialog, the batch halts immediately and preserves every profile already sent.</li>
              <li>Never share or commit <code>.env</code> or <code>./playwright-profile</code> (both are gitignored).</li>
            </ul>
          </section>

          <section id="faq" className="space-y-5 border-t border-line pt-10">
            <h2 className="text-[19px] font-bold tracking-tight text-ink">Troubleshooting</h2>
            <div className="space-y-4 text-[13.5px] leading-relaxed">
              <div>
                <h3 className="font-semibold text-ink">Browser says Missing</h3>
                <p className="mt-0.5 text-quiet">
                  Run <code>npm run ensure:browser</code> in the project folder, then click Retry in the banner.
                </p>
              </div>
              <div>
                <h3 className="font-semibold text-ink">Database says Offline</h3>
                <p className="mt-0.5 text-quiet">
                  Confirm <code>MONGODB_URI</code> in <code>.env</code> and verify your current IP is allowed under MongoDB Atlas Network Access, then restart the server.
                </p>
              </div>
              <div>
                <h3 className="font-semibold text-ink">I refreshed the page during a run</h3>
                <p className="mt-0.5 text-quiet">
                  Your Review queue stays saved in session storage, and the page picks up an active search, invitation run or sync where it is.
                </p>
              </div>
              <div>
                <h3 className="font-semibold text-ink">Profile failed with Email verification required</h3>
                <p className="mt-0.5 text-quiet">
                  That member&apos;s privacy settings require knowing their email address before connecting. The runner dismisses the prompt safely and moves to the next profile.
                </p>
              </div>
              <div>
                <h3 className="font-semibold text-ink">Using Windows and Mac together</h3>
                <p className="mt-0.5 text-quiet">
                  Your outreach history (Sent, Later, Skipped, Failed) is shared automatically through MongoDB Atlas. Just sign into LinkedIn once inside Chromium on each computer.
                </p>
              </div>
            </div>
          </section>
        </article>

        {/* Quiet sticky anchor list */}
        <aside className="hidden lg:block">
          <nav aria-label="On this page" className="sticky top-10 space-y-2 border-l border-line pl-4">
            <p className="mb-3 text-[11.5px] font-semibold text-faint">On this page</p>
            {SECTIONS.map((s) => (
              <a
                key={s.id}
                href={`#${s.id}`}
                className="block text-[12.5px] text-quiet no-underline hover:text-ink"
              >
                {s.label}
              </a>
            ))}
          </nav>
        </aside>
      </div>
    </div>
  );
}
