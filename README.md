# AutoConnect

*Grow your network, skip the grunt work.*

AutoConnect helps you find the right people on LinkedIn, review them before reaching out, and send connection requests at a calm, paced rhythm — directly in your own browser.

Instead of manually clicking through pages of search results or risking blind automation on the wrong people, you search by company, location, or role, decide **Send**, **Later**, or **Skip** for each person, and let AutoConnect handle the sending while remembering everyone you have already contacted, saved, or skipped.

> [!NOTE]
> LinkedIn's Terms of Service prohibit automated outreach tools. Use modest batch sizes, realistic delays, and this tool at your own risk.

---

## What It Does

The start page (`/`) says what the app does, offers the next step, and links to every page.

1. **Search (`/search`)** — Find people on LinkedIn by **Company**, **Location**, and **Role / Title**, combine fields with **And** / **Or**, and preview the exact query before running. The settings are on the same screen: **People to find** (`1–150`), **Wait between invites** (default `15–45s`), and **Daily invite limit** (default `60`), above which the app asks you first. Searching never sends anything.
2. **Review (`/review`)** — People you already invited are hidden automatically, and existing 1st-degree or pending connections are skipped during search. Every new person starts as **Send**; switch exceptions to **Later** (saved to send another day) or **Skip** (hidden from future searches, with an optional note). Click any name or photo to open their profile in a new tab.
3. **Activity (`/activity`)** — Track live progress, the active profile, the countdown until the next invite, and a running log of results. You can browse other pages mid-run without interrupting it. If LinkedIn asks you to sign in, verify 2FA, or solve a CAPTCHA, AutoConnect pauses automatically until you finish it in the browser and click **Resume** — or click **Stop run** at any time.
4. **History (`/history`)** — Browse every person you have **Sent**, saved for **Later**, **Skipped**, **Failed**, or already **Accepted**. Filter by company, location, or date range, sort, group by company or date, edit skip notes inline, send **Later** or retry **Failed** invites individually or in bulk (up to 100), and view past runs.
5. **Connections (`/connections`)** — See everyone this app invited and whether they are **Accepted**, **Still pending**, **No longer pending**, or **Not checked yet**, with a state filter and a search by name, headline or company. **Sync now** opens LinkedIn in the app's browser and reads two pages, Sent invitations and Connections; it changes nothing there. LinkedIn does not say why an invitation is no longer pending: the person may have declined, or it was withdrawn or expired.
6. **Guide (`/guide`)** — How to use each page, what the statuses mean, how to keep your account safe, and common questions. The set-up is in this README.

---

## Built With Safety in Mind

- **Always visible browser** — Every run happens in a browser window you can watch (`headless: false`).
- **Your LinkedIn login stays on your device** — AutoConnect never asks for your password or stores it anywhere. You sign in once inside the browser window on each machine, and the session stays local in `./playwright-profile`.
- **No note templates** — Invites are sent without a personalized note, avoiding free-account monthly note limits.
- **Better search accuracy** — Targets 2nd- and 3rd-degree connections only. In `AND` searches, mapped locations (`Hyderabad`, `Bengaluru` / `Bangalore`, `Chennai`) and `Google` use LinkedIn's built-in filters, and any other company uses LinkedIn's **Current companies** dropdown when available.
- **Progress is saved as you go** — Each result is recorded immediately after that profile finishes, so stopping mid-run never loses work.
- **Soft limits & automatic stops** — Going over your 24-hour soft limit asks for confirmation instead of locking you out. If LinkedIn shows a weekly invitation limit warning, the run stops immediately and keeps unsent profiles in Review.
- **Clean browser handling** — Completed searches and send batches close the browser automatically (stopped, rate-limited, or failed runs leave it open so you can check what happened).

---

## Prerequisites

- **Node.js 20.19 or later**
- **MongoDB Atlas** URI (used to store your history, skip notes, run logs, and default settings; allowlist your IP under **Network Access**)
- **Playwright Chromium** (installed automatically during setup)

---

## Quick Start

### 1. Install dependencies
```bash
npm run install:all
```
Playwright is pinned to `1.60.0` and `server/scripts/ensureBrowser.js` installs Chromium automatically if missing. If you installed offline, run this once online:
```bash
npm run ensure:browser
```

### 2. Configure `.env`
Copy [`.env.example`](.env.example) to `.env` in the repo root and add your MongoDB Atlas URI:

```env
HOST=127.0.0.1
PORT=4000
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/linkedin_outreach?retryWrites=true&w=majority
PLAYWRIGHT_USER_DATA_DIR=./playwright-profile
```

### 3. Run the app

**Single-host mode (recommended for daily use):** builds the frontend and serves both the app and API at **http://127.0.0.1:4000**.
```bash
npm start
```

**Dev mode (hot reload):** run both together from the repo root:
```bash
npm run dev
```
Or run them in separate terminals:
```bash
# Terminal 1 — API (http://127.0.0.1:4000)
cd server
npm run dev

# Terminal 2 — Web UI (http://127.0.0.1:5173, proxies /api to :4000)
cd client
npm run dev
```

### 4. First-time LinkedIn sign-in
Fill in a search and click **Find people**. A browser window opens using `./playwright-profile`:
1. Sign in to LinkedIn (and complete any 2FA or CAPTCHA) in that window.
2. Click **Resume** on the **Activity** page (or **Stop run** to cancel).

Your login stays saved locally on that device for future runs.

Never share or commit `.env` or `./playwright-profile`: they hold your database password and your LinkedIn session. Git already ignores both. Two computers can share one history by using the same Atlas database; sign in to LinkedIn once on each.

If the bottom of the app says that the database is not connected, check `MONGODB_URI` in `.env` and that Atlas allows the IP address you have now, then restart the app. If it says that the browser is not installed, run `npm run ensure:browser` and press **Try again**.

### Optional: Import legacy CLI history
If you previously used the archived CLI script (`data/profiles_log.md`), import sent profiles once (safe to re-run):
```bash
npm run import:legacy
```

---

## Scripts & Testing

| Command | Description |
| :--- | :--- |
| `npm run install:all` | Install root, server, and client dependencies and ensure Chromium is installed |
| `npm start` | Build `client/dist` and serve UI + API on `HOST:PORT` |
| `npm run dev` | Run server (`:4000`) and Vite client (`:5173`) concurrently |
| `npm run build:client` | Build the production React bundle into `client/dist` |
| `npm run ensure:browser` | Check and install the pinned Playwright Chromium binary if missing |
| `npm run import:legacy` | Idempotently import `Live Request Sent` rows from `data/profiles_log.md` |
| `npm test` | Run the server and client tests. They never read `.env`, reach your Atlas database, or open LinkedIn: the server tests use a throwaway local MongoDB (downloaded once, about 85 MB) and a headless browser that sees small test pages instead of LinkedIn |
| `npm run test:server` / `npm run test:client` | Run only one side's tests |
| `npm run legacy:test` | Run unit tests for the archived CLI script |
| `npm run legacy:cli` | Run the archived CLI script at `legacy/script.js` |

---

## Project Structure

```text
├── client/                  # React 18 + Vite frontend, plain CSS
│   ├── public/favicon.svg
│   ├── src/
│   │   ├── api/             # client.js (REST helpers), jobStream.js (live run events and reconnecting)
│   │   ├── components/      # Page layout, rows, dialogs, run dock and other shared parts
│   │   ├── context/         # WorkbenchContext, plus the live run (jobState) and saved Review queue (stagedQueue)
│   │   ├── pages/           # LandingPage, SearchPage, ReviewPage, ActivityPage, HistoryPage, ConnectionsPage, GuidePage, and their helpers in lib/
│   │   ├── styles/          # app.css (colours, type, dialogs, bars), pages.css (everything else)
│   │   └── utils/           # Avatar initials, list of pages, query preview, run settings checks
│   └── test/                # Client unit tests
├── server/                  # Express + Mongoose + Playwright API server
│   ├── automation/          # browser, checkpoint, connect, delay, search, selectors, sync
│   ├── config/              # env and MongoDB connection helpers
│   ├── models/              # Profile, Run, Settings schemas
│   ├── routes/              # health, settings, automation, profiles, connections, runs
│   ├── scripts/             # ensureBrowser.js, importLegacyLog.js
│   ├── services/            # jobManager, connectionSync, deduplicate, profileDecisions, interruptedRuns, requestGuard, shutdown
│   ├── test/                # API, database, and browser automation tests
│   ├── test-helpers/        # Isolated test environment, throwaway MongoDB, offline browser
│   └── utils/               # Canonical LinkedIn URL normalization and the debug logger
├── legacy/                  # Archived CLI script and its unit tests
│   ├── script.js
│   └── test/
├── .env.example
└── package.json
```

---

## Current Limitations

- **Syncing connections is manual and not risk-free:** Nothing syncs until you click **Sync now**, and LinkedIn has to be set to English. LinkedIn's terms prohibit unapproved automation, which includes a read-only sync.
- **Personal desktop use only:** The server binds to `127.0.0.1` by default and has no multi-user auth.
- **LinkedIn markup changes:** DOM selectors are centralized in `server/automation/selectors.js` with fallback chains so future LinkedIn UI updates stay contained in one file.
