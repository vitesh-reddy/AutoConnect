# LinkedIn Outreach Workbench

A local React + Express + Playwright + MongoDB Atlas web app for reviewing LinkedIn profiles before sending paced, blank connection requests (`Send without a note`).

- **Always headed (`headless: false`):** Watch every run in a visible Chromium window and solve login / 2FA / CAPTCHA prompts manually with Pause/Resume.
- **MongoDB Atlas persistence:** Outreach history (`sent`, `skipped`, `failed`, `accepted`), skip notes, runs, and settings sync across machines.
- **Local browser session:** LinkedIn cookies stay local in `./playwright-profile` (gitignored).
- **Blank requests only:** No personalized message notes or templates.

> [!NOTE]
> LinkedIn’s Terms of Service prohibit automated outreach tools. Use conservative pacing and limits at your own risk.

---

## Prerequisites

1. **Node.js 20+** (tested on Node `v22.24.0`).
2. **MongoDB Atlas URI** (with your current IP allowlisted under Atlas **Network Access**).
3. **Playwright Chromium** installed on your machine.

---

## Setup

### 1. Install Dependencies
```bash
npm run install:all
```

### 2. Playwright Chromium
Playwright `1.60.0` is pinned and `server/scripts/ensureBrowser.js` runs automatically on `npm install` (and inside `npm run install:all`) to download Chromium if missing. If you installed offline, run:
```bash
npm run ensure:browser
```
*(The server also checks Chromium on startup and exposes `browserReady` on `GET /api/health`.)*

### 3. Configure `.env`
Copy [`.env.example`](file:///c:/Users/klvit/Documents/Web%20Projects/LinkedIn%20Request%20Automater/.env.example) to `.env` in the repo root and fill in your MongoDB Atlas URI:

```env
HOST=127.0.0.1
PORT=4000
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/linkedin_outreach?retryWrites=true&w=majority
PLAYWRIGHT_USER_DATA_DIR=./playwright-profile
```

### 4. Optional: Import Legacy CLI History
If you previously used the CLI script (`data/profiles_log.md`), import sent profiles once (idempotent):
```bash
npm run import:legacy
```

---

## Running the App

### Single-host mode (`npm start`)
Builds `client/dist` and serves **both** the React app and Express API from one address:
```bash
npm start
```
Open **http://127.0.0.1:4000**.

### Two-host dev mode (separate hot-reload servers)
Run in two terminals:
```bash
# Terminal 1 — Express API (http://127.0.0.1:4000)
cd server
npm run dev

# Terminal 2 — Vite React client (http://127.0.0.1:5173, proxies /api to :4000)
cd client
npm run dev
```
*(Or run both together from the root with `npm run dev`.)*

---

## First-Time LinkedIn Login

When you click **Fetch Profiles** on a new device, a visible Chromium window opens using `./playwright-profile`. If LinkedIn shows `/login`, 2FA, or a CAPTCHA:
1. Complete authentication directly in the Chromium window.
2. Click **Resume** in the web UI.

Your session persists locally in `./playwright-profile` for future runs.

---

## Tests & Archive

- **Server unit tests:** `npm test` (runs `node --test` inside `server/`).
- **Frontend production build:** `npm run build:client`.
- **Legacy CLI script:** Archived at `legacy/script.js` for reference (`npm run legacy:cli`).
