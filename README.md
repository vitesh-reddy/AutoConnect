# AutoConnect

A LinkedIn outreach app that runs on your own computer. It finds people, lets you decide about each one, and sends the invites one at a time in a browser window you can watch.

You search by company, location or role. Everyone the search finds waits in a list, where you choose Send, Later or Skip for each person. AutoConnect then opens each profile, sends an invite without a note and waits a random time before the next one. It remembers everyone you invited, saved or skipped, so nobody is invited twice, and it can check later who accepted.

> [!WARNING]
> LinkedIn's terms do not allow automation it has not approved. That covers sending invites, searching and syncing with this app, and LinkedIn can restrict an account for it. Keep the numbers low and use AutoConnect at your own risk.

## Screenshots

These are from a local copy with invented people.

<table>
  <tr>
    <td width="50%"><img src="docs/images/screenshots/landing.webp" alt="The start page with the headline You choose who to invite, and a small list of invented people to try the choices on"><br>The start page, with a list to try the choices on</td>
    <td width="50%"><img src="docs/images/screenshots/search.webp" alt="The Search page with company, location and role joined by And or Or, the settings below and the recent searches"><br>Search, with the settings and recent searches</td>
  </tr>
  <tr>
    <td><img src="docs/images/screenshots/review.webp" alt="The Review page listing people, each with Send, Later and Skip, and a bar at the bottom to send 38 invites"><br>Review, where you decide about each person</td>
    <td><img src="docs/images/screenshots/daily-limit.webp" alt="A question over the Review page: this goes over your daily limit of 20 invites, with Cancel and Send"><br>The question before a send goes over your daily limit</td>
  </tr>
  <tr>
    <td><img src="docs/images/screenshots/activity.webp" alt="The Activity page during a run, with the countdown to the next invite and the result for each person"><br>Activity, while a run is going on</td>
    <td><img src="docs/images/screenshots/connections.webp" alt="The Connections page with the last sync and, for each invited person, Accepted, Still pending or Not checked yet"><br>Connections, which shows who accepted</td>
  </tr>
  <tr>
    <td><img src="docs/images/screenshots/history.webp" alt="The History page filtered by the location Hyderabad, with a line that says 30 of 120 people and a Clear filters button"><br>History, filtered by location</td>
    <td><img src="docs/images/screenshots/history-dark.webp" alt="The History page in the dark theme"><br>The dark theme</td>
  </tr>
</table>

On a narrow window:

<table>
  <tr>
    <td width="33%"><img src="docs/images/screenshots/phone-landing.webp" alt="The start page at phone width"><br>Start page</td>
    <td width="33%"><img src="docs/images/screenshots/phone-review.webp" alt="Review at phone width, with the send button at the bottom"><br>Review</td>
    <td width="33%"><img src="docs/images/screenshots/phone-activity.webp" alt="A run at phone width, with the countdown and the results"><br>Activity</td>
  </tr>
</table>

## What each page does

| Page | What you do there |
|---|---|
| Start page, `/` | See what the app does, go on with what is waiting, or open any page. |
| Search, `/search` | Fill in a company, a location, a role, or a mix joined with And or Or. Location and Role take several values with commas between them, so `Pune, Mumbai` finds people in either city. The page shows the search in words before it runs. The settings are below it: how many people to find (1 to 150), the wait between invites (15 to 45 seconds unless you change it) and the daily invite limit (60 unless you change it). Searching sends nothing. |
| Review, `/review` | Everyone new starts on Send. Change the exceptions to Later, which keeps them for another day, or Skip, which leaves them out of later searches and can hold a reason. Click a name to open the profile in a new tab. People you already invited are left out. |
| Activity, `/activity` | Follow the search, the invites or the sync while it runs, with the countdown to the next invite and the result for each person. You can use the other pages meanwhile. If LinkedIn wants a sign-in or a security check, the run pauses until you finish it in the LinkedIn window and press Resume. Stop run ends it at any time. |
| Connections, `/connections` | See everyone you invited from this app as Accepted, Still pending, No longer pending or Not checked yet. Sync now reads your Sent invitations and Connections pages on LinkedIn and changes nothing there. |
| History, `/history` | Find everyone you sent, saved, skipped or failed to invite. Filter by status, company, location or date, sort, and group by company or date. Edit a skip reason in place, and send saved people or retry failed ones one by one or up to 100 in a run. Past runs lists earlier sends. |
| Guide, `/guide` | How to use each page, what the statuses mean, how to keep your account safe, and common questions. |

The pages are in [`client/src/pages`](client/src/pages).

## Tech stack

| Part | Built with |
|---|---|
| Client | React 18, Vite 5, React Router 7, plain CSS with the Archivo font |
| Server | Node.js 20.19 or later, Express 4, Mongoose 9, server-sent events |
| Browser automation | Playwright 1.60.0 with its own Chromium, always in a visible window |
| Data | MongoDB Atlas |
| Tests | Node's test runner, Testing Library on jsdom, a throwaway local MongoDB, Chromium on test pages |

## How it works

Four docs go deeper than this README.

### Architecture

One Node.js process serves the page and a JSON API on `127.0.0.1:4000`, stores its data in MongoDB Atlas and drives a visible Chromium window with Playwright. A search, a send and a sync are each a job, and only one job runs at a time. The page follows it over server-sent events and picks it up again after a reload. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### Sending invites

- **You choose first.** Nothing goes out until you press Send in Review or History.
- **Only the right person.** The app clicks a Connect button only when it belongs to the profile it opened, and sends the invite without a note.
- **Each result is saved before the next wait,** so a run that stops halfway loses nothing.
- **The daily limit is a question, not a lock.** Going over it asks you first. LinkedIn's own weekly limit ends the run.

See [docs/SENDING_INVITES.md](docs/SENDING_INVITES.md).

### Connections sync

The sync reads two LinkedIn pages and matches people by the link to their profile. It never sends, accepts or withdraws anything. When it cannot be sure about someone, it leaves them as they were. See [docs/CONNECTIONS_SYNC.md](docs/CONNECTIONS_SYNC.md).

### API

The endpoints sit under `/api`, grouped as `/api/automation`, `/api/profiles`, `/api/connections`, `/api/runs`, `/api/settings` and `/api/health`. See [docs/API.md](docs/API.md).

## Running it

### What you need

- **Node.js 20.19 or later.**
- **A MongoDB Atlas database.** Under Network Access, allow the IP address of your computer.
- **Chromium for Playwright.** The install step downloads it.

### 1. Install

```bash
npm run install:all
```

This installs the packages for the root, the server and the client. [`ensureBrowser.js`](server/scripts/ensureBrowser.js) downloads Chromium when it is missing. If you were offline, run this once when you are back online:

```bash
npm run ensure:browser
```

### 2. Fill in `.env`

Copy [`.env.example`](.env.example) to `.env` in the repo root and put in your MongoDB address:

```env
HOST=127.0.0.1
PORT=4000
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/linkedin_outreach?retryWrites=true&w=majority
PLAYWRIGHT_USER_DATA_DIR=./playwright-profile
```

| Variable | What it does |
|---|---|
| `MONGODB_URI` | The database that keeps your people, runs and settings. Without it the app starts, but it cannot search, send or save. |
| `HOST` | The address the server listens on, `127.0.0.1` by default. Leave it there: the app has no sign-in, so anyone who can reach it can use your LinkedIn session. |
| `PORT` | The port, 4000 by default. |
| `PLAYWRIGHT_USER_DATA_DIR` | The folder that keeps the LinkedIn session, `./playwright-profile` by default. |
| `LOG_FILE` | Optional. Where the debug log goes, `./logs/app.log` by default. |

### 3. Start

For daily use, build the page and serve everything from one address, **http://127.0.0.1:4000**:

```bash
npm start
```

For development, run the server and Vite together, with the page on http://127.0.0.1:5173:

```bash
npm run dev
```

Or use two terminals:

```bash
# Terminal 1, the API on http://127.0.0.1:4000
cd server
npm run dev

# Terminal 2, the page on http://127.0.0.1:5173, which passes /api on to port 4000
cd client
npm run dev
```

### 4. Sign in to LinkedIn once

Fill in a search and press **Find people**. A browser window opens.

1. Sign in to LinkedIn in that window, with any code or CAPTCHA it asks for. AutoConnect never asks for your password.
2. Press **Resume** on the Activity page, or **Stop run** to give up.

The session stays in `./playwright-profile` on this computer for the next time. To use a second computer, point it at the same database and sign in to LinkedIn there once.

Never share or commit `.env` or `./playwright-profile`. They hold your database password and your LinkedIn session, and Git ignores both.

### When something is wrong

| What you see | What to do |
|---|---|
| The database is not connected | Check `MONGODB_URI` in `.env`, and that Atlas allows the IP address you have now. Then restart the app. |
| The browser for LinkedIn is not installed | Run `npm run ensure:browser`, then press **Try again**. |
| Chrome closed while it was opening | Try again. If it keeps happening, the saved browser profile may be damaged: rename the `playwright-profile` folder and sign in to LinkedIn again. |
| A sync cannot read the LinkedIn pages | Set LinkedIn to English, check that both pages open normally, then sync again. |

### Bring over the old command-line history

AutoConnect began as a command-line script, which is kept in [`legacy/`](legacy). If you have its log at `data/profiles_log.md`, import the people it invited. Running it twice adds nobody twice.

```bash
npm run import:legacy
```

## Scripts

Run these from the repo root.

| Script | What it runs |
|---|---|
| `npm run install:all` | Installs everything, and Chromium if it is missing. |
| `npm start` | Builds the page and serves the page and API together. |
| `npm run dev` | The server and Vite together. Both pick up a change by themselves. |
| `npm run build:client` | Builds the page into `client/dist`. |
| `npm run ensure:browser` | Installs Playwright's Chromium if it is missing. |
| `npm test` | All tests, server first. `npm run test:server` and `npm run test:client` run one side. |
| `npm run lint` | Looks for mistakes with ESLint. |
| `npm run format` | Formats the code with Prettier. `npm run format:check` only looks. |
| `npm run import:legacy` | Imports the invites from the old script's log. |
| `npm run legacy:test` | The tests of the archived script. `npm run legacy:cli` runs the script itself. |

## Tests

The server has 499 tests in 27 files, and the client has 285 in 24 files. They cover the API against a real MongoDB, the search, send and sync code in a real Chromium, and every page of the app as a user would use it.

The tests never read `.env`, reach your database or open LinkedIn. The server tests start a throwaway MongoDB, which is downloaded once and is about 85 MB, and a headless browser that sees small test pages instead of LinkedIn.

## Project structure

```
AutoConnect/
├── client/                React app
│   ├── src/
│   │   ├── pages/         one file per page
│   │   ├── components/    the parts of the pages, in a folder per area
│   │   ├── context/       the state that all pages share
│   │   ├── hooks/         lists, the active run, the Review list, focus, dialogs
│   │   ├── lib/           plain functions: texts, dates, addresses, checks
│   │   ├── api/           REST calls and the live event stream
│   │   └── styles/        base.css for colours and basics, then one file per part
│   ├── test/              client tests
│   └── test-helpers/      opens the app on a pretend server
├── server/
│   ├── app.js             puts the API and the built page together
│   ├── index.js           starts the server
│   ├── middleware/        request guard, database check, error handler
│   ├── routes/            endpoints, one file per group
│   ├── services/          jobs, searches, sends, syncs, saved choices, shutdown
│   ├── automation/        the browser window, all LinkedIn selectors, search/, connect/ and sync/
│   ├── models/            Profile, Run and Settings
│   ├── config/            environment and the database connection
│   ├── scripts/           Chromium install and the import of the old log
│   ├── utils/             profile links and the debug log
│   ├── test/              server tests
│   └── test-helpers/      test database, offline browser and an isolated environment
├── legacy/                the archived command-line script and its tests
└── docs/                  architecture, API, sending, sync, and the images
```

## Limits

- **For one person on one computer.** There is no sign-in, and the server listens only on this computer.
- **LinkedIn in English.** The app looks for English labels such as Connect and Pending. The sync stops when LinkedIn is in another language.
- **It depends on LinkedIn's pages.** When LinkedIn changes them, the app may need an update. Every selector is in [`selectors.js`](server/automation/selectors.js). The words it looks for are in [`inviteWords.js`](server/automation/connect/inviteWords.js) and [`syncWords.js`](server/automation/sync/syncWords.js).
- **Syncing is manual.** Nothing is checked until you press Sync now.

## Credit

Built by [vitesh-reddy](https://github.com/vitesh-reddy).
