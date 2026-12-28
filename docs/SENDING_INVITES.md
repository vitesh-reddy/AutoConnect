# Sending invites

This document follows a person from a LinkedIn search to an invite: how the search is made, what Review does, how the app finds the right Connect button, what counts as sent, and how a run ends. The code is in [`search.js`](../server/automation/search/search.js) and [`connect.js`](../server/automation/connect/connect.js), and [`sendRun.js`](../server/services/sendRun.js) joins them to the database.

[ARCHITECTURE.md](ARCHITECTURE.md) explains jobs, pauses and the event stream. [API.md](API.md) lists the endpoints.

## Contents

- [The search](#the-search)
- [Review](#review)
- [The daily limit](#the-daily-limit)
- [One run](#one-run)
- [Finding the right Connect button](#finding-the-right-connect-button)
- [What counts as sent](#what-counts-as-sent)
- [Waits](#waits)
- [When LinkedIn wants you](#when-linkedin-wants-you)
- [How a run ends](#how-a-run-ends)
- [Sending from History](#sending-from-history)
- [What the tests cover](#what-the-tests-cover)

## The search

A search has up to three fields, company, location and role, with And or Or between them. [`buildSearchQuery()`](../server/automation/search/searchQuery.js#L60-L103) turns them into the address of a LinkedIn people search. Only 2nd and 3rd degree connections are searched, so people you already know are left out from the start.

Location and Role can hold up to five values each, with commas between them. Any of them counts as a match, so `Hyderabad, Pune` becomes `("Hyderabad" OR "Pune")`. Empty and repeated values are ignored. A name that has a comma of its own goes in quotes, as in `"Manager, Payments"`. Company is always one name, because names like "Acme, Inc." have commas.

LinkedIn limits how many ANDs and ORs one search may have, without saying how many. The app cannot tell a search that LinkedIn refused from one without results, so a long search that finds nobody is worth trying again with fewer values.

When And and Or are mixed, brackets are added from left to right, and the Search page shows the same brackets before you run it.

LinkedIn's own filters find better matches than words do. So when every join is And, the app uses them where it can:

| Field | What the app does |
|---|---|
| Hyderabad, Bengaluru, Bangalore or Chennai | uses LinkedIn's location filter [[CP1](../server/automation/search/knownFilters.js#L1-L7)] |
| Google | uses LinkedIn's company filter [[CP2](../server/automation/search/knownFilters.js#L9-L11)] |
| Any other company | opens LinkedIn's Current companies filter, types the name, and picks it only if the names match [[CP3](../server/automation/search/companyFilter.js#L37-L68)] |
| Everything else | goes into the search words, in quotes |

With several locations, the location filter is used only if it knows all of them. If it does not know one, as in `Hyderabad, Pune`, all of them go into the search words.

"Acme Pvt. Ltd." and "Acme" count as one company, and "Acme" and "Acme Labs" do not. If the company is not in the filter's list, the app searches for it as words.

### Reading the results

The search scrolls each results page, reads its cards and goes to the next page. It leaves out hidden members, people you are connected to, and people who already have a Pending button [[CP4](../server/automation/search/searchCards.js#L58-L82)].

It ends when it has as many people as you asked for, or when LinkedIn has no more pages. It also ends after five pages in a row with nobody new [[CP5](../server/automation/search/search.js#L150-L151)], and it never opens more than 40 pages [[CP6](../server/automation/search/search.js#L113)].

A search that is stopped halfway keeps the people it found. They go to Review, and the result says that the search did not finish.

## Review

[`deduplicateProfiles()`](../server/services/deduplicate.js) sorts the people by what the app already knows about them:

| The app has them as | In Review |
|---|---|
| nobody yet | listed, set to Send |
| Failed | listed, set to Send, with a Failed before mark |
| Later | hidden, with a box to show them |
| Skipped | hidden, with a box to show them |
| Sent or Accepted | left out, and counted in the line at the top |

Nothing is saved while you choose. **Save** stores your Later and Skip choices without sending. **Send** stores them too, and starts the run. People you left on Send are saved only once their profile has been visited, so closing the tab never marks anyone as skipped.

If a filter hides people who are set to Send, the bar says how many of the invites go to them.

## The daily limit

Before a send starts, the page asks the server how many invites went out in the last 24 hours. If the new ones would take you over your limit, it shows the numbers and asks. You can send anyway or go back [[CP7](../client/src/hooks/useDailyLimitCheck.js#L4-L14)].

The limit is 60 unless you change it. It is a reminder and not a lock, and the server does not enforce it. LinkedIn has a weekly limit of its own, and reaching that one does end the run.

## One run

![One send run between the page, the server, MongoDB and the LinkedIn window](images/sending-invites-run.png)

The numbers match the diagram.

1. The page sends everyone set to Send, with the Later and Skip choices that are not saved yet.
2. The server leaves out people who are already invited or connected. An old Review tab can still list them [[CP8](../server/services/sendRun.js#L37-L50)]. Then it takes the lock, so a second click cannot start a second run.
3. It saves the Later and Skip choices and creates the run.
4. It answers with the job and the run.
5. The page opens the event stream and shows Activity.
6. For each person, the page hears who is next.
7. The LinkedIn window opens the profile.
8. The app reads what the page shows.
9. If there is a Connect button that is surely theirs, it clicks it and chooses to send without a note.
10. It waits for LinkedIn's answer.
11. It saves the result and adds it to the run's counts [[CP9](../server/services/sendRun.js#L95-L117)].
12. It tells the page.
13. It waits before the next person, unless this was the last one.
14. At the end it saves how the run went.
15. It closes the LinkedIn window if the run completed.
16. `job_done` brings the page the result.

Step 11 comes before the wait on purpose. If you stop the run, close the app or lose power during the wait, every invite so far is already on record. If a result cannot be saved, the run stops, because more invites would go out without a record [[CP10](../server/automation/connect/connect.js#L93-L103)].

## Finding the right Connect button

A profile page has more than one Connect button. "People you may know" shows strangers with their own, and a wrong click would invite one of them. Sending an invite cannot be undone, so the app refuses any button that is not shown to belong to the person it came for.

- **Only their own card counts.** The app finds the heading with the name and looks inside the section around it, not on the whole page [[CP11](../server/automation/connect/profileCard.js#L5-L26)].
- **The button says who it is for.** An invite link must hold this person's profile name, and a label such as "Invite Asha Menon to connect" must hold their name [[CP12](../server/automation/connect/connectControl.js#L33-L54)].
- **A button that names nobody** is used only when it is the only one in the card [[CP13](../server/automation/connect/connectControl.js#L56-L93)].
- **The More menu** is opened when the card has no Connect button, because some profiles keep it there [[CP14](../server/automation/connect/profileCard.js#L33-L53)].
- **A moved profile** is followed only when it still shows the same name [[CP15](../server/automation/connect/visitProfile.js#L34-L37)].

Remove, Disconnect and Withdraw buttons are never clicked. A Message button proves nothing, because LinkedIn also shows it on strangers.

## What counts as sent

These are the main cases:

| What LinkedIn shows | Result | Saved as |
|---|---|---|
| The invite was sent, or the profile turned Pending | `sent` | Sent, with the time |
| The dialog closed without a word | `sent` | Sent, with the time |
| Pending before the app did anything | `already_pending` | Sent, and a date only if the app had one |
| 1st degree, or Remove connection in the menu | `already_connected` | Accepted |
| It wants the person's email address | `failed` | Failed: Email verification required |
| No Connect button | `failed` | Failed: Connect button unavailable |
| A Connect button that may be someone else's | `failed` | Failed: Could not confirm that the Connect button belongs to this profile |
| An error message | `failed` | Failed: LinkedIn could not send the invitation |
| The app clicked, and no answer came | `failed` | Failed, with the note that the invite may have gone out |
| The weekly invitation limit | ends the run | nothing, the person stays in Review |

A dialog that closes cleanly counts as sent. Calling it a failure would make you invite the same person again [[CP16](../server/automation/connect/inviteDialog.js#L98-L106)].

When no answer comes, the app says so instead of guessing [[CP17](../server/automation/connect/outcomes.js#L7-L12)]. A retry opens the profile and looks for Pending first, so it is right in both cases.

People who were already invited do not add to the 24-hour count, because their invite did not go out today.

LinkedIn sometimes warns that you are close to the weekly limit. That is only a warning, so the app closes it and goes on [[CP18](../server/automation/connect/inviteDialog.js#L128-L139)].

## Waits

| After | Wait |
|---|---|
| an invite or a failure | a random time between your two settings, 15 to 45 seconds by default |
| someone who was already invited or connected | 2 to 4 seconds |

The page counts the seconds down. Stop ends a wait at once. The settings can go from 5 seconds up to 120 for the shorter one and 300 for the longer one.

## When LinkedIn wants you

LinkedIn can ask for a sign-in, a code or a CAPTCHA at any moment. [`detectCheckpoint()`](../server/automation/checkpoint.js#L29-L51) sees this from the address of the page or from a CAPTCHA on it. The run then pauses, the page says what to do, and nothing happens until you press Resume or Stop run. The app does not try to get past a check by itself.

After Resume, the app checks again and opens the same profile again, because signing in can leave the browser anywhere. If it had already clicked Connect before the pause and the profile now shows Pending, that was its own invite, and it counts as sent [[CP19](../server/automation/connect/visitProfile.js#L84-L102)].

If LinkedIn interrupts the same profile four times, the app gives up on that person and goes on.

## How a run ends

| End | Status | LinkedIn window | People not reached |
|---|---|---|---|
| Everyone was visited | `completed` | closes | none |
| You pressed Stop run | `aborted` | stays open | stay in Review |
| You closed the LinkedIn window | `aborted` | is closed | stay in Review |
| The weekly invitation limit | `rate_limited` | stays open | stay in Review |
| A result could not be saved, or something broke | `failed` | stays open | stay in Review |

Stop does not lose an invite. If the app had just clicked Send, it still waits a few seconds for LinkedIn's answer and saves the result before it ends.

Ctrl+C in the terminal stops the run in the same way. After a crash or a power cut, the app marks the run as failed at a later start. The invites and counts saved so far are correct in both cases.

## Sending from History

Saved and failed people can be sent from History, one by one, as a selection, or all of them at once, up to 100 in a run. History uses the same route and the same rules as Review.

Before it sends, the page loads the list again. If someone in it was sent, skipped or removed since, nothing goes out and the page asks you to look again [[CP20](../client/src/lib/historyRows.js#L21-L26)].

## What the tests cover

[`connect.test.js`](../server/test/automation/connect.test.js) runs the real code in Chromium on small pages: every result in the table above, strangers' Connect buttons in several places, checks before and after the click, a closed window, and Stop during a wait. [`search.test.js`](../server/test/automation/search.test.js) does the same for the search, and [`send.test.js`](../server/test/routes/send.test.js) covers what is saved.

The pages in the tests are written for them. A change on LinkedIn does not make a test fail, so watch the first few people after a longer break.
