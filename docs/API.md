# AutoConnect API guide

One Express server serves a JSON API under `/api` to the page. This guide lists every route, what it takes, what it returns, and the events a running job sends. Each section links the route file it describes, and the code is the final word.

The other docs are the [README](../README.md), the [architecture](ARCHITECTURE.md), [sending invites](SENDING_INVITES.md) and the [connections sync](CONNECTIONS_SYNC.md).

## Contents

- [Address and access](#address-and-access)
- [Requests and answers](#requests-and-answers)
- [All endpoints](#all-endpoints)
- [Health](#health)
- [Settings](#settings)
- [Automation](#automation)
- [Profiles](#profiles)
- [Connections](#connections)
- [Runs](#runs)
- [Job events](#job-events)
- [Data shapes](#data-shapes)
- [Error codes](#error-codes)

## Address and access

The server listens on `http://127.0.0.1:4000`. `HOST` and `PORT` in `.env` change that.

```bash
curl http://127.0.0.1:4000/api/health
```

There is no sign-in. Instead, the server refuses requests that do not come from the app itself ([`requestGuard.js`](../server/middleware/requestGuard.js)):

- The `Host` must be an IP address, `localhost`, the `HOST` setting or this computer's name. Anything else gets `403 HOST_NOT_ALLOWED`.
- An `Origin`, when a browser sends one, must be the app's own address or the Vite server on port 5173. Anything else gets `403 CORS_ORIGIN_DENIED`.

## Requests and answers

- Send bodies as JSON with `Content-Type: application/json`, up to 2 MB. A bigger one answers `413`.
- Dates are ISO 8601 in UTC, such as `2026-12-27T06:30:00.000Z`.
- An error has one shape, with a sentence for people and a code for programs:

```json
{ "error": "Another run is still going. Wait for it to finish, or stop it, then try again.", "code": "JOB_CONFLICT" }
```

- Routes that need the database answer `503 DB_DISCONNECTED` while it is not connected. The tables below mark them with a yes.

## All endpoints

| Method and path | Database | What it does |
|---|---|---|
| `GET /api/health` | no | whether the database and browser are ready, and the active job |
| `GET /api/settings` | yes | read the settings |
| `PUT /api/settings` | yes | change the settings |
| `GET /api/automation/daily-count` | yes | invites of the last 24 hours |
| `POST /api/automation/fetch` | yes | start a search |
| `POST /api/automation/send` | yes | start sending invites |
| `POST /api/automation/sync` | yes | start a connections sync |
| `GET /api/automation/stream/:jobId` | no | follow a job's events |
| `POST /api/automation/resume/:jobId` | no | go on after a pause |
| `POST /api/automation/abort/:jobId` | no | stop a job |
| `GET /api/profiles` | yes | the History list, with filters and counts |
| `POST /api/profiles/save-decisions` | yes | save Later and Skip choices |
| `POST /api/profiles/skip-batch` | yes | save Skip choices only |
| `POST /api/profiles/bulk-update` | yes | move several people to Later or Skipped |
| `POST /api/profiles/bulk-delete` | yes | remove several people |
| `PATCH /api/profiles/:id` | yes | change one person's status or skip note |
| `DELETE /api/profiles/:id` | yes | remove one person |
| `GET /api/connections` | yes | everyone the app invited, with their answers |
| `GET /api/runs` | yes | past sends |

Any other path under `/api` answers `404 NOT_FOUND`.

## Health

[`health.js`](../server/routes/health.js)

### `GET /api/health`

Always answers `200` while the server runs. If the first connection to the database failed, this call tries again and waits up to 3 seconds for it.

```json
{
  "status": "ok",
  "db": "connected",
  "browserReady": true,
  "browserExecutablePath": "/path/to/chromium",
  "activeJob": { "jobId": "job_1798340400000_a1b2c3", "type": "send", "state": "running" }
}
```

`db` is `connected` or `disconnected`. `activeJob` is `null` when nothing runs. Its `type` is `fetch`, `send` or `sync`, and its `state` is `running`, `paused_for_attention` or `aborting`.

## Settings

[`settings.js`](../server/routes/settings.js), with the limits in [`Settings.js`](../server/models/Settings.js#L4-L16)

### `GET /api/settings`

Creates the settings with their defaults the first time.

| Field | Default | Allowed | What it is |
|---|---|---|---|
| `defaultMaxFetch` | 50 | 1 to 150 | People to find, as the Search page starts |
| `minDelaySec` | 15 | 5 to 120 | the shortest wait between invites |
| `maxDelaySec` | 45 | 5 to 300 | the longest wait between invites |
| `dailySoftLimit` | 60 | 1 to 200 | the daily invite limit the app asks at |

### `PUT /api/settings`

Send any of the four fields. The others keep their value. Answers with all four.

Every value must be a whole number inside its limits, and `minDelaySec` cannot be more than `maxDelaySec`. Otherwise it answers `400 INVALID_SETTINGS`.

## Automation

[`automation.js`](../server/routes/automation.js)

The three start routes answer `202` at once and work on in the background. Follow the job with its [events](#job-events). They share these errors:

| Status | Code | When |
|---|---|---|
| 409 | `JOB_CONFLICT` | another job is active |
| 500 | `BROWSER_NOT_INSTALLED` | Playwright's Chromium is missing |

### `GET /api/automation/daily-count`

```json
{ "sentLast24h": 12, "dailySoftLimit": 60 }
```

Counts people whose invite went out in the last 24 hours, whether or not they accepted since.

### `POST /api/automation/fetch`

Starts a search. At least one of the first three fields is needed.

| Field | Type | Default | Notes |
|---|---|---|---|
| `company` | text | empty | |
| `location` | text | empty | |
| `role` | text | empty | |
| `companyLocationOp` | `AND` or `OR` | `AND` | joins company and location, or company and role when location is empty |
| `locationRoleOp` | `AND` or `OR` | `AND` | joins location and role |
| `mode` | `AND`, `OR` or `CUSTOM` | `AND` | the older form: `OR` sets both joins, unless they are given |
| `maxFetch` | whole number | 50 | 1 to 150 |

Answers `202 { "jobId": "..." }`, or `400 INVALID_SEARCH` with the reason.

### `POST /api/automation/send`

Starts sending invites to `selectedProfiles`, in order.

| Field | Type | Notes |
|---|---|---|
| `selectedProfiles` | list of [people](#a-person-found-by-a-search) | needed, at least one |
| `laterProfiles` | list of people | saved as Later when the run starts |
| `skippedProfiles` | list of people, each with an optional `skipNote` | saved as Skipped when the run starts |
| `searchContext` | object | the search they came from: `company`, `location`, `role`, both joins, `maxFetch` |
| `fetchedCount` | whole number | how many people the search found, for the list of past runs |

The server leaves out people who are already invited or connected. The waits come from the saved settings, not from this request. The daily limit is not checked here: the page asks about it before it sends this.

```json
{ "jobId": "job_1798340400000_a1b2c3", "runId": "676e4f0a1b2c3d4e5f601234", "alreadySentCount": 2 }
```

| Status | Code | When |
|---|---|---|
| 400 | `EMPTY_SELECTION` | `selectedProfiles` is empty |
| 400 | `INVALID_SELECTION` | none of them has a LinkedIn profile link |
| 400 | `ALREADY_SENT` | everyone in it is already invited or connected |

### `POST /api/automation/sync`

Takes no body. Answers `202 { "jobId": "..." }`, or `400 NOTHING_TO_SYNC` when nobody has an open invite.

### `GET /api/automation/stream/:jobId`

The job's events as server-sent events. It first sends what has happened so far, then each new event, and a comment line every 15 seconds to keep the connection open. A job can be read for 10 minutes after it ends. The server does not close the connection after `job_done`, so close it yourself.

Answers `404 JOB_NOT_FOUND` for a job it does not know.

```bash
curl -N http://127.0.0.1:4000/api/automation/stream/job_1798340400000_a1b2c3
```

### `POST /api/automation/resume/:jobId`

Lets a paused job go on. Answers `{ "ok": true }`, `404 JOB_NOT_FOUND`, or `409 JOB_NOT_PAUSED`.

If LinkedIn still shows the check, the job pauses again.

### `POST /api/automation/abort/:jobId`

Asks a job to stop. Answers `{ "ok": true, "status": "aborting" }`, or `"status": "idle"` when it had already ended, or `404 JOB_NOT_FOUND`. The job is over when `job_done` arrives.

## Profiles

[`profiles.js`](../server/routes/profiles.js)

Only people who are `later`, `skipped` or `failed` can be moved or removed. `sent` and `accepted` are locked, so that nobody is invited twice.

### `GET /api/profiles`

| Query | Default | Values |
|---|---|---|
| `status` | `all` | `all`, `sent`, `accepted`, `later`, `skipped`, `failed` |
| `q` | empty | looks in the name, headline, company, location and skip note |
| `company` | empty | the exact company, in any case, or `__none__` for people without one |
| `location` | empty | the exact location, in any case, or `__none__` |
| `range` | `all` | `all`, `today`, `7d`, `30d` |
| `sort` | `newest` | `newest`, `oldest`, `name_asc`, `company_asc` |
| `page` | 1 | from 1 |
| `limit` | 25 | 1 to 100 |

`range` and the two date orders use the date History shows: when the invite went out for `sent`, when you were connected for `accepted`, and the last change for the others. A value that is not in the table counts as the default.

```json
{
  "items": [],
  "total": 30,
  "page": 1,
  "totalPages": 2,
  "counts": { "all": 30, "sent": 9, "later": 9, "skipped": 3, "failed": 3, "accepted": 6 },
  "facets": {
    "companies": [{ "value": "Globex", "count": 8 }],
    "locations": [{ "value": "Hyderabad", "count": 30 }],
    "blankCompanyCount": 4,
    "blankLocationCount": 6
  }
}
```

`items` are [saved people](#a-saved-person). Every count follows the other filters, so the number beside a choice is how many people that choice would list. `counts` ignores only the status filter, `companies` only the company filter, and `locations` only the location filter. Each facet holds the 50 most common values.

### `POST /api/profiles/save-decisions`

Saves choices from Review without sending anything. Takes `laterProfiles`, `skippedProfiles` and `searchContext`, in the same form as [send](#post-apiautomationsend).

```json
{ "savedLaterCount": 3, "savedSkippedCount": 1 }
```

People who are already invited are left as they are and not counted. Answers `400 EMPTY_DECISIONS` when both lists are empty. A skip note longer than 500 characters is cut.

### `POST /api/profiles/skip-batch`

The same for `skippedProfiles` alone. Answers `{ "savedCount": 1 }`, or `400 EMPTY_SKIPS`.

### `POST /api/profiles/bulk-update`

| Field | Notes |
|---|---|
| `ids` | 1 to 500 ids |
| `status` | `later` or `skipped` |
| `skipNote` | optional, for `skipped`, up to 500 characters |

```json
{ "matchedCount": 4, "updatedCount": 4 }
```

Locked people are left alone, so `updatedCount` can be lower than the number of ids. Moving someone to `later` clears their skip note. Errors are `400` with `INVALID_IDS`, `INVALID_STATUS` or `NOTE_TOO_LONG`.

### `POST /api/profiles/bulk-delete`

Takes `ids`, 1 to 500. Answers `{ "deletedCount": 4 }`, or `400 INVALID_IDS`. Locked people stay.

### `PATCH /api/profiles/:id`

Takes `status` (`later` or `skipped`), `skipNote` (up to 500 characters), or both. Answers with the [saved person](#a-saved-person).

| Status | Code | When |
|---|---|---|
| 400 | `INVALID_ID` | the id is not valid |
| 400 | `EMPTY_UPDATE` | neither field was sent |
| 400 | `INVALID_STATUS`, `NOTE_TOO_LONG` | the value is not allowed |
| 404 | `NOT_FOUND` | nobody has this id |
| 409 | `STATUS_LOCKED` | the person is invited or connected, so the status cannot change |

### `DELETE /api/profiles/:id`

Removes the record, so a later search can find this person as new. Answers `{ "deleted": true, "id": "..." }`, or `INVALID_ID`, `NOT_FOUND` or `STATUS_LOCKED` as above.

## Connections

[`connections.js`](../server/routes/connections.js), with the query in [`connectionList.js`](../server/services/connectionList.js#L21-L72)

### `GET /api/connections`

Lists the people this app invited. Someone who was already connected when the app first opened their profile is not one of them.

| Query | Default | Values |
|---|---|---|
| `state` | `all` | `all`, `accepted`, `pending`, `not_pending`, `unchecked` |
| `q` | empty | looks in the name, headline and company |
| `page` | 1 | from 1 |
| `limit` | 25 | 1 to 100 |

```json
{
  "items": [
    {
      "_id": "676e4f0a1b2c3d4e5f601234",
      "profileUrl": "https://www.linkedin.com/in/<name>",
      "name": "Asha Menon",
      "headline": "Product designer",
      "company": "Globex",
      "location": "Bengaluru",
      "avatarUrl": "",
      "state": "accepted",
      "sentAt": "2026-12-20T05:12:00.000Z",
      "acceptedAt": "2026-12-22T06:30:00.000Z",
      "inviteCheckedAt": "2026-12-26T15:57:00.000Z"
    }
  ],
  "total": 24,
  "page": 1,
  "totalPages": 1,
  "counts": { "all": 60, "accepted": 24, "pending": 29, "not_pending": 5, "unchecked": 2 },
  "lastSync": null
}
```

Accepted people are sorted by the day they accepted, and every other list by the day of the invite, newest first. `counts` follow `q` but not `state`. `acceptedAt` is a day without a time, stored as noon on this computer's clock, and it is `null` when LinkedIn shows no date.

`lastSync` is `null` before the first sync. After that it has `finishedAt`, `status`, `message` and every field of the [sync summary](#job_done).

## Runs

[`runs.js`](../server/routes/runs.js)

### `GET /api/runs`

Past sends, newest first. `limit` is 1 to 100, and 20 by default. Answers `{ "items": [] }` with [runs](#a-run). Searches and syncs are not listed.

## Job events

Each event has a name and a JSON payload:

```
event: send_progress
data: {"index":3,"total":40,"profileUrl":"https://www.linkedin.com/in/<name>","name":"Asha Menon","state":"sent","errorReason":null,"sentCount":3,"failedCount":0}
```

| Event | In | Payload |
|---|---|---|
| `fetch_progress` | search | `collected`, `target`, `page` |
| `fetch_complete` | search | the [people found](#fetch_complete) |
| `send_progress` | send | `index`, `total`, `profileUrl`, `name`, `state`, `errorReason`, `sentCount`, `failedCount` |
| `delay_tick` | send | `remainingSec`, `totalDelaySec`, `nextProfileName`, once a second |
| `sync_progress` | sync | `stage` (`invitations` or `connections`), `read` on this page, `settled` and `total` people |
| `sync_result` | sync | `profileId`, `profileUrl`, `name`, `state`, `acceptedAt` |
| `needs_attention` | any | `reason`, and a `message` that says what to do |
| `resumed` | any | `message` |
| `job_done` | any | the [result](#job_done), always the last event |

A page that connects again gets the events from the start, so handling one twice must do no harm. The server keeps the latest 250, with only the newest `delay_tick`, `sync_progress`, and `send_progress` for each person.

### `send_progress` states

| State | Means |
|---|---|
| `visiting` | the profile is being opened |
| `sent` | the invite went out |
| `already_pending` | an invite was already waiting |
| `already_connected` | you are connected |
| `failed` | it did not go out, or LinkedIn did not confirm it. `errorReason` says which |

### `needs_attention` reasons

| Reason | Means |
|---|---|
| `login_required` | LinkedIn wants a sign-in |
| `checkpoint_or_captcha` | LinkedIn opened a verification page |
| `captcha_frame` | a CAPTCHA is on the page |

### `fetch_complete`

| Field | What it holds |
|---|---|
| `freshProfiles` | people the app does not have yet, and people whose invite failed, who also have `previousError` |
| `previouslyLater` | people saved for later, with `_id` and `updatedAt` |
| `previouslySkipped` | people you skipped, with `_id`, `skipNote` and `updatedAt` |
| `alreadySentCount` | how many were left out because they are invited or connected |
| `totalScraped` | everyone the search read |

### `job_done`

```json
{
  "type": "send",
  "status": "aborted",
  "runId": "676e4f0a1b2c3d4e5f601234",
  "summary": { "sentCount": 4, "failedCount": 1, "laterCount": 0, "skippedCount": 0, "targetCount": 40 },
  "message": "Stopped by user"
}
```

| Status | Means |
|---|---|
| `completed` | it did everything |
| `aborted` | you stopped it or closed the LinkedIn window |
| `failed` | something went wrong. `message` says what |
| `rate_limited` | LinkedIn's invitation limit ended a send |

`summary` depends on the type:

| Type | Fields |
|---|---|
| `fetch` | `freshCount`, `previouslyLaterCount`, `previouslySkippedCount`, `alreadySentCount`, `totalScraped` |
| `send` | `sentCount`, `failedCount`, `laterCount`, `skippedCount`, `targetCount` |
| `sync` | `totalCount`, `acceptedCount`, `pendingCount`, `notPendingCount`, `uncheckedCount`, `invitationsRead`, `connectionsRead`, `invitationsList`, `connectionsList` |

The last two say how far each page was read: `complete`, `partial`, `unreadable`, or `skipped` when it was not opened.

`summary` is empty when a job ended before it got anywhere, for example when the browser did not open. A failed job can also have a `code`: `BROWSER_LAUNCH_FAILED`, `BROWSER_NOT_INSTALLED`, or `LAYOUT_NOT_RECOGNISED` for a sync that could read neither page.

## Data shapes

### A person found by a search

Only `profileUrl` has to be there. The rest is saved as it is given.

| Field | Type |
|---|---|
| `profileUrl` | a LinkedIn profile link, in any form |
| `name`, `headline`, `company`, `location` | text |
| `avatarUrl` | the address of the photo |
| `degree` | `2nd`, `3rd` or `3rd+` |
| `isVerified` | true or false |
| `snippet` | the line LinkedIn shows under a result |
| `mutualText`, `mutualAvatars` | the mutual connections line, and up to 3 photos |

### A saved person

Everything above, and:

| Field | Type |
|---|---|
| `_id` | id |
| `status` | `sent`, `later`, `skipped`, `failed` or `accepted` |
| `skipNote` | up to 500 characters |
| `searchContext` | the search that found them: `company`, `location`, `role`, `companyLocationOp`, `locationRoleOp`, `mode`, `queryPreview` |
| `sentAt` | when the invite went out. For someone whose invite LinkedIn did not confirm, when it may have |
| `acceptedAt` | the day you were connected. For someone you already knew, when the app noticed |
| `inviteState` | `pending`, `not_pending` or `null` |
| `inviteCheckedAt` | when a sync last found their answer |
| `errorReason` | why the invite failed, or a note about it |
| `createdAt`, `updatedAt` | dates |

### A run

| Field | Type |
|---|---|
| `_id` | id |
| `startedAt`, `completedAt` | dates |
| `status` | `running`, `completed`, `aborted`, `failed` or `rate_limited` |
| `abortReason` | what ended it early, or `null` |
| `searchParams` | the search, as in `searchContext`, with `maxFetch` |
| `fetchedCount`, `targetCount` | people the search found, and people to invite |
| `sentCount`, `failedCount` | results |
| `laterCount`, `skippedCount` | choices saved when it started |
| `createdAt`, `updatedAt` | dates |

## Error codes

| Status | Code | Where |
|---|---|---|
| 400 | `INVALID_JSON` | any body that is not valid JSON |
| 400 | `INVALID_SETTINGS` | settings |
| 400 | `INVALID_SEARCH` | fetch |
| 400 | `EMPTY_SELECTION`, `INVALID_SELECTION`, `ALREADY_SENT` | send |
| 400 | `NOTHING_TO_SYNC` | sync |
| 400 | `EMPTY_DECISIONS`, `EMPTY_SKIPS` | saving choices |
| 400 | `INVALID_ID`, `INVALID_IDS`, `INVALID_STATUS`, `NOTE_TOO_LONG`, `EMPTY_UPDATE` | profiles |
| 403 | `HOST_NOT_ALLOWED`, `CORS_ORIGIN_DENIED` | any request from outside the app |
| 404 | `NOT_FOUND` | an unknown path or person |
| 404 | `JOB_NOT_FOUND` | stream, resume, abort |
| 404 | `CLIENT_NOT_BUILT` | opening the page before it was built |
| 409 | `JOB_CONFLICT` | the three start routes |
| 409 | `JOB_NOT_PAUSED` | resume |
| 409 | `STATUS_LOCKED` | changing or removing one person |
| 500 | `BROWSER_NOT_INSTALLED` | the three start routes |
| 500 | `INTERNAL_ERROR` | anything unexpected |
| 503 | `DB_DISCONNECTED` | every route that needs the database |
