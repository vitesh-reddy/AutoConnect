# AutoConnect architecture

AutoConnect is one Node.js process on your own computer. It serves a React page and a JSON API, keeps its data in MongoDB Atlas, and drives a visible Chromium window that is signed in to your LinkedIn account.

This document explains how the parts fit together. The endpoints are listed in [API.md](API.md), how an invite is sent is in [SENDING_INVITES.md](SENDING_INVITES.md), and how the app finds out who accepted is in [CONNECTIONS_SYNC.md](CONNECTIONS_SYNC.md).

## Contents

- [System overview](#system-overview)
- [Jobs](#jobs)
- [Client](#client)
- [Server](#server)
- [Data model](#data-model)
- [Security](#security)
- [Tests](#tests)
- [Code layout](#code-layout)

## System overview

![AutoConnect's page, server, LinkedIn window and stored data, and what each one talks to](images/architecture-system-overview.png)

| Part | Built with | Code |
|---|---|---|
| Page | React 18, Vite 5, React Router 7, plain CSS | [`client/`](../client/) |
| Server | Node.js, Express 4, server-sent events | [`server/`](../server/) |
| LinkedIn window | Playwright 1.60.0 and its Chromium | [`server/automation/`](../server/automation/) |
| Database | MongoDB Atlas through Mongoose 9 | [`server/models/`](../server/models/) |

With `npm start`, Express serves both the API and the built page from `client/dist` on one address, and any path that is not a file gets `index.html`, so React Router handles it [[CP1](../server/app.js#L42-L59)]. With `npm run dev`, Vite serves the page on port 5173 and passes `/api` on to port 4000 [[CP2](../client/vite.config.js#L8-L26)].

LinkedIn is reached in two ways. The server drives the Chromium window, which keeps its session in `playwright-profile/`. And the page loads profile photos straight from the address LinkedIn gave for them, without a referrer. When a photo does not load, it shows the person's initials [[CP3](../client/src/components/people/ProfileAvatar.jsx#L4-L27)].

## Jobs

A search, a send and a sync are the three things that open LinkedIn, and each one is a job. They share one browser window and one LinkedIn account, so only one job runs at a time. A second start request answers `409 JOB_CONFLICT` [[CP4](../server/services/jobManager.js#L90)].

![The states of a job, from the start request to job_done, with the pause and Stop](images/architecture-job-life.png)

1. The start request answers `202` with a `jobId`. The work goes on in the background.
2. The page opens `GET /api/automation/stream/:jobId` and gets every event so far, then each new one as it happens [[CP5](../server/services/jobManager.js#L173-L186)].
3. When LinkedIn shows a sign-in, a security check or a CAPTCHA, the job emits `needs_attention` and waits. There is no time limit. Resume lets it go on, and Stop ends it [[CP6](../server/services/jobManager.js#L51-L74)].
4. Every job ends with one `job_done` event that has a status, the counts and a sentence for the user.

The [`JobManager`](../server/services/jobManager.js) keeps up to 250 events per job, for a page that reconnects. A countdown sends one event a second, which would push the results out of that list. So a new countdown tick replaces the last one, and so does a new sync count or a new state of the same person [[CP7](../server/services/jobManager.js#L15-L23)]. The events stay readable for 10 minutes after the job ends.

The LinkedIn window closes when a job completes. After any other end it stays open, so you can see what LinkedIn shows.

## Client

### Routes

[`App.jsx`](../client/src/App.jsx) puts every page inside one shell, [`AppShell`](../client/src/components/layout/AppShell.jsx), and one state provider. An unknown path goes to the start page.

| Path | Page | What it shows |
|---|---|---|
| `/` | [`LandingPage`](../client/src/pages/LandingPage.jsx) | what the app does, and the next step |
| `/search` | [`SearchPage`](../client/src/pages/SearchPage.jsx) | the search form, the settings and recent searches |
| `/review` | [`ReviewPage`](../client/src/pages/ReviewPage.jsx) | the people a search found, with a choice for each |
| `/activity` | [`ActivityPage`](../client/src/pages/ActivityPage.jsx) | the running job, or the last one |
| `/connections` | [`ConnectionsPage`](../client/src/pages/ConnectionsPage.jsx) | who accepted, and the sync |
| `/history` | [`HistoryPage`](../client/src/pages/HistoryPage.jsx) | everyone the app knows, and past runs |
| `/guide` | [`GuidePage`](../client/src/pages/GuidePage.jsx) | how to use the app |

History and Connections keep their filters, page and search text in the address, so Back undoes a filter and a reload keeps it.

### State

There is no state library. [`WorkbenchContext`](../client/src/context/WorkbenchContext.jsx) holds what several pages need: the running job, the Review list with your choices, the settings, the invites of the last 24 hours, and whether the database and the browser are ready. Each of these is a hook of its own in [`hooks/`](../client/src/hooks/).

Three things are also kept in the tab's `sessionStorage`, so a reload loses nothing [[CP8](../client/src/lib/storage.js#L1-L5)]:

| Key | Holds |
|---|---|
| `autoconnect_staged_review_v1` | the Review list, your choices and the search behind it |
| `autoconnect_active_job_v1` | the run this tab follows, with its results so far |
| `autoconnect_run_settings_v1` | settings you changed but did not save as default |

The theme is in `localStorage`. The browser asks before it closes or reloads the tab during a run, or while Review has choices you have not saved [[CP9](../client/src/hooks/useActiveRun.js#L29-L36)].

### Following a job

[`jobStream.js`](../client/src/api/jobStream.js) opens the event stream and keeps it open. Because the server replays its events on every connection, [`reduceJobEvent`](../client/src/lib/jobState.js#L14-L42) gives the same result when it sees an event twice.

When the connection drops, the page asks `/api/health` what is going on [[CP10](../client/src/api/jobStream.js#L60-L85)]:

- If the server does not answer, it keeps trying every 1.5 seconds.
- If the same job is still active, it connects again.
- If the job is over, it asks for the stream once more, because the result stays readable for a while.
- If the server no longer knows the job, for example after a restart, the page says that it lost contact and what to check.

A second tab, or a tab opened later, finds the job through the same health check and follows it too.

### Clicks that cannot be undone

Sending an invite cannot be taken back, so a quick second click must never land on a button that sends. The first click may have closed a dialog or moved the list, which puts another button under the pointer.

[`useSecondClickGuard`](../client/src/hooks/useSecondClickGuard.js) listens to every click before React does. It drops a second click within 700 ms and 24 pixels of the first when it lands on something marked `data-sends`, `data-stops` or `data-writes`, or on a link that opens a profile [[CP11](../client/src/hooks/useSecondClickGuard.js#L7-L31)]. Clicks from the keyboard always count.

### Lists

Review, History and Connections share the same rules:

- A line above the list says how many people it shows, names each filter that hides others, and has a button to clear them ([`ShownLine`](../client/src/components/ui/ShownLine.jsx)).
- While another list loads, the last one stays in place, faded and out of reach, so no click can meet a person from the wrong list ([`SkipList`](../client/src/components/ui/SkipList.jsx)).
- An empty list says why it is empty and offers the next step ([`Empty`](../client/src/components/ui/Empty.jsx)).

### Look

The colours are variables at the top of [`base.css`](../client/src/styles/base.css#L2-L55), with a second set for the dark theme. Each one has a meaning.

| Variable | Light | Dark | Used for |
|---|---|---|---|
| `--mark` | `#ffdc2e` | `#f7d02c` | sending, and the background of the start page |
| `--pen` | `#3a3fb0` | `#b6b9ff` | Later, and the ring around what has the focus |
| `--tick` | `#13693f` | `#84dbad` | accepted, connected |
| `--red` | `#b82525` | `#ffa097` | failed, or needs you |
| `--ink` | `#1a1a1a` | `#f0f1ef` | text and the main button |
| `--desk`, `--sheet` | `#dde2e3`, `#ffffff` | `#25292b`, `#33383b` | the sidebar and the page |

`base.css` also has the dialogs and the bars at the bottom. The other files in [`styles/`](../client/src/styles/) each cover one part of the app or one size of window, and [`main.jsx`](../client/src/main.jsx) loads them in order, because later ones override earlier ones. A test works out the contrast of the text colours in both themes and fails below 4.5 to 1 ([`styles.test.js`](../client/test/styles.test.js)).

The layout follows the window:

| Window | What changes |
|---|---|
| Wider than 1140 px | sidebar, and lists with all their columns |
| 881 to 1140 px | sidebar, and rows that fold onto a second line |
| 880 px and less | a Menu button instead of the sidebar, and one column |
| 881 to 1400 px wide, or wider than 880 px and up to 680 px high | everything a step smaller, for 14-inch laptops with scaled-up displays [[CP12](../client/src/styles/laptop.css#L3)] |

A page is never wider than 1760 px, and stands in the middle of a wider window.

### Keyboard and screen readers

A page change moves the focus to the new page's title. When a pressed button disappears with its row, [`usePageFocus.js`](../client/src/hooks/usePageFocus.js) moves the focus on instead of losing it. Dialogs keep the focus inside, close with Escape and give the focus back ([`useDialog.js`](../client/src/hooks/useDialog.js)). The start, a pause and the end of a run are announced, but not each second of a countdown.

## Server

### Request order

[`createApp()`](../server/app.js#L18-L62) sets up every request in this order:

1. [`requestGuard`](../server/middleware/requestGuard.js) refuses other websites, as [Security](#security) explains.
2. JSON bodies up to 2 MB are parsed.
3. The six routers under `/api` answer. All but health, the event stream, resume and abort first check that the database is connected, and answer `503` when it is not ([`requireDb`](../server/middleware/requireDb.js)).
4. Any other path under `/api` answers `404` as JSON.
5. Everything else gets the built page, or a `404` that says how to build it.
6. The error handler turns every error into `{ error, code }` and writes it to the log [[CP13](../server/middleware/errorHandler.js#L5-L14)].

### Layers

| Folder | What it does |
|---|---|
| [`middleware/`](../server/middleware/) | the request guard, the database check and the error handler |
| [`routes/`](../server/routes/) | reads and checks a request, and shapes the answer |
| [`services/`](../server/services/) | the job manager, what a search, a send and a sync save, the lists of History and Connections, shutdown |
| [`automation/`](../server/automation/) | everything that touches LinkedIn |
| [`models/`](../server/models/) | the three Mongoose schemas |

`automation/` knows nothing about the database. The send code gets a function to call with each result, and the sync gets one for each answer it finds, so the same code runs in the tests against pages made for them. Every selector is in [`selectors.js`](../server/automation/selectors.js). The phrases it looks for are in [`inviteWords.js`](../server/automation/connect/inviteWords.js) for invites and [`syncWords.js`](../server/automation/sync/syncWords.js) for the sync.

### The LinkedIn window

[`browser.js`](../server/automation/browser.js) keeps one Chromium window with a saved profile, always visible [[CP14](../server/automation/browser.js#L79-L87)]. Opening and closing wait for each other, because Chromium locks its profile folder and two launches at once would fail [[CP15](../server/automation/browser.js#L14-L21)]. If you close the window, the next job opens a new one.

### Config

[`env.js`](../server/config/env.js) reads `.env` from the repo root. The tests skip that file, so they cannot reach the real database [[CP16](../server/config/env.js#L7-L9)].

| Variable | Default |
|---|---|
| `HOST` | `127.0.0.1` |
| `PORT` | `4000` |
| `MONGODB_URI` | none, and the app starts without a database |
| `PLAYWRIGHT_USER_DATA_DIR` | `./playwright-profile` |
| `LOG_FILE` | `./logs/app.log` |

The server starts even when the database cannot be reached. Every health check then tries the first connection again, so the app recovers without a restart once the network is back [[CP17](../server/config/db.js#L38-L50)].

### Shutdown and interrupted runs

Ctrl+C, a closed terminal or a crash runs the same steps in order: stop the job, close the browser, close the database connection, close the server [[CP18](../server/services/shutdown.js#L27-L47)]. Each step gets at most 5 seconds, so one that hangs does not hold up the next. Closing the browser matters, because a Chromium that is left behind keeps its profile locked.

A power cut leaves no time for that, and a run would stay `running` in the database for ever. So at the start, and again 15 minutes later, the server closes runs that have not been updated for 15 minutes [[CP19](../server/services/interruptedRuns.js#L6-L29)]. It waits that long because another computer may share the database and still be sending.

### Logging

[`logger.js`](../server/utils/logger.js) writes to `logs/app.log` and starts a new file at 5 MB, keeping one old one. It leaves out database addresses, and the value of any field whose name looks like a password, token or cookie [[CP20](../server/utils/logger.js#L5-L41)]. The sync logs counts only, because the LinkedIn pages it reads also list people who have nothing to do with this app.

## Data model

![The three collections and their fields, and what is kept in the browser, in memory and in files](images/architecture-data-model.png)

| Collection | One document is | Indexes |
|---|---|---|
| [`profiles`](../server/models/Profile.js) | a person | `profileUrl` unique, `(status, updatedAt)`, `(status, sentAt)` |
| [`runs`](../server/models/Run.js) | a send | `startedAt` |
| [`settings`](../server/models/Settings.js) | the settings, always one document | `key` unique |

`profileUrl` is what makes a person the same person. Every link is brought to one form first, `https://www.linkedin.com/in/<name>` in lower case and without a query [[CP21](../server/utils/normalizeUrl.js#L1-L47)].

### A person's status

| Status | Means | How it changes |
|---|---|---|
| `later` | saved for another day | you can send, skip or remove them |
| `skipped` | left out of later searches | Later, or Undo skip, which removes the record |
| `failed` | the invite did not go out, or LinkedIn did not confirm it | you can retry, or choose Later, Skip or Remove |
| `sent` | the invite went out, or LinkedIn showed one waiting | only a sync changes it, to `accepted` |
| `accepted` | you are connected | it stays |

People who are `sent` or `accepted` are locked. The API refuses to move or remove them, and a late failure or an old Review tab cannot overwrite them, because losing such a record would mean inviting that person twice [[CP22](../server/services/profileDecisions.js#L27-L39)].

A `sent` person also has an `inviteState`, which the sync sets to `pending` or `not_pending`. `null` means that no sync has found an answer yet.

## Security

There is no sign-in, because the app is for the person at the computer. These rules keep others out:

- **Only this computer.** The server listens on `127.0.0.1` unless `HOST` says otherwise.
- **No other website.** A page you visit could send requests to `127.0.0.1`. The guard refuses a request whose `Origin` is not the app itself [[CP23](../server/middleware/requestGuard.js#L33-L39)].
- **No borrowed name.** A website can point its own domain at `127.0.0.1` to look like the app. So the guard accepts only IP addresses, `localhost`, the `HOST` setting and this computer's own name as the host [[CP24](../server/middleware/requestGuard.js#L16-L30)].
- **Text stays text.** Search words are escaped before they become a pattern [[CP25](../server/utils/escapeRegex.js#L1-L6)].
- **No password.** You sign in to LinkedIn yourself, in its own window. The session stays in `playwright-profile/`, and the app never sees the password.

## Tests

`npm test` runs both sides with Node's own test runner.

| Side | Files | Tests | How |
|---|---|---|---|
| Server | 27 | 499 | the real routes and models against a throwaway MongoDB, and the real automation code in Chromium |
| Client | 24 | 285 | the whole app on jsdom with a pretend server, and the helpers on their own |

[`testEnv.js`](../server/test-helpers/testEnv.js) runs before every server test and replaces the settings with throwaway ones. [`db.js`](../server/test-helpers/db.js) starts a local MongoDB and refuses any other host. [`browser.js`](../server/test-helpers/browser.js) opens Chromium with every request answered from memory, so a test page has a real `linkedin.com` address and nothing reaches the internet. On the client, [`app.js`](../client/test-helpers/app.js) opens the real app on any path with answers the test chooses.

These tests show that the code does what it should with the pages it was written for. They cannot show that LinkedIn still looks like that.

## Code layout

| Folder | What's in it |
|---|---|
| [`client/src/pages/`](../client/src/pages/) | one file per page |
| [`client/src/components/`](../client/src/components/) | the parts of the pages, in a folder per area. `ui/` has those that every page uses |
| [`client/src/context/`](../client/src/context/) | the state that all pages share |
| [`client/src/hooks/`](../client/src/hooks/) | everything that uses React state: lists, the active run, the Review list, focus, dialogs |
| [`client/src/lib/`](../client/src/lib/) | plain functions: texts, dates, addresses, checks |
| [`client/src/api/`](../client/src/api/) | one function per endpoint, and the event stream |
| [`client/src/styles/`](../client/src/styles/) | the style sheets, in the order that `main.jsx` loads them |
| [`server/routes/`](../server/routes/) | one router per group of endpoints |
| [`server/middleware/`](../server/middleware/) | request guard, database check, error handler |
| [`server/services/`](../server/services/) | jobs, searches, sends, syncs, saved choices, lists, interrupted runs, shutdown |
| [`server/automation/`](../server/automation/) | the window, waits, sign-in checks and selectors, with `search/`, `connect/` and `sync/` |
| [`server/models/`](../server/models/) | Profile, Run, Settings |
| [`server/scripts/`](../server/scripts/) | installing Chromium, importing the old log |
| [`legacy/`](../legacy/) | the command-line script this app grew out of |
