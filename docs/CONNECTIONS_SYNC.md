# Connections sync

LinkedIn does not tell an app when somebody accepts an invite. The sync finds out by reading two pages of your own account, Sent invitations and Connections, and comparing them with the people this app invited. It starts only when you press **Sync now** on the Connections page.

The reading is in [`sync.js`](../server/automation/sync.js) and [`syncPage.js`](../server/automation/syncPage.js), and the saving in [`connectionSync.js`](../server/services/connectionSync.js). [ARCHITECTURE.md](ARCHITECTURE.md) explains jobs, pauses and the event stream.

## Contents

- [What it does and does not do](#what-it-does-and-does-not-do)
- [The four answers](#the-four-answers)
- [How one person is settled](#how-one-person-is-settled)
- [Reading a list to its end](#reading-a-list-to-its-end)
- [Which rows count](#which-rows-count)
- [What is saved](#what-is-saved)
- [How a sync ends](#how-a-sync-ends)
- [What it cannot know](#what-it-cannot-know)
- [What the tests cover](#what-the-tests-cover)

## What it does and does not do

| It does | It never does |
|---|---|
| open the two pages in the LinkedIn window you can watch | open anyone's profile |
| scroll, and press the list's own Load more or Show more button | send, accept, withdraw, message, follow or remove |
| look for people this app invited | save or log anyone else who is on those pages [[CP1](../server/automation/sync.js#L8-L10)] |
| pause when LinkedIn wants a sign-in | try to get past a check |

The Load more button is the one thing it can click. The text must be exactly that kind of label, and nothing on the button may mention withdraw, remove, message, connect or follow [[CP2](../server/automation/selectors.js#L305-L312)]. The app checks the button again at the moment of the click, in the same step [[CP3](../server/automation/syncPage.js#L300-L309)].

LinkedIn's terms cover reading by a tool as well as sending. A sync is not free of risk, so run it when you want to know something, not all the time.

## The four answers

| On the page | Means |
|---|---|
| Accepted | They are in your Connections. |
| Still pending | Your invite is in Sent invitations. |
| No longer pending | The invite is gone from Sent invitations, and they are not in your Connections. |
| Not checked yet | No sync has found an answer for them so far. |

**No longer pending does not mean that they said no.** The person may have turned the invite down, you may have withdrawn it, or it may have expired. LinkedIn does not say which, so the app does not either.

## How one person is settled

![The questions a sync asks about one person, and the answer each one leads to](images/connections-sync-one-person.png)

The sync looks for everyone whose status is Sent [[CP4](../server/services/connectionSync.js#L77-L87)]. It matches people by the link to their profile, never by name, because two people can share a name.

1. **Sent invitations** is read first. Everyone found there is still pending, and that is saved at once.
2. **Connections** is read next, unless everyone already has an answer. Everyone found there has accepted, with the day LinkedIn shows. If someone is on both pages, Connections wins.
3. For the rest, the app asks whether it has seen enough to say that the invite is gone. That needs all of this [[CP5](../server/automation/sync.js#L350-L360)]:
   - Sent invitations was read to its end, and every row was understood.
   - Connections was read to its end, or far enough past the day of the invite, and every row was understood.
   - Nobody with the same name is there under another link, because people can change their link.
   - No row names them as a mutual connection.
   - The sync was not cut short.
4. Anyone who fails one of these is left as they were, and counted as could not be checked.

So a doubt never changes a record. The price is that some people stay unanswered until a later sync.

Someone an earlier sync marked No longer pending is still looked for. If they turn up, their answer changes. If not, they keep it, and the sync does not read on because of them.

### Past the day of the invite

Connections can be long, and it is sorted by the newest first. Nobody can have accepted an invite before it was sent, so there is no need to read years of older connections.

The app stops early only when it has at least 10 rows, every one of them has a date, the dates run from new to old, and the last one is two days or more before the invite [[CP6](../server/automation/sync.js#L56-L62)]. If the list is sorted in another way, the app reads it to the end.

## Reading a list to its end

LinkedIn loads these lists bit by bit, so the end is easy to miss. The app counts a list as read to its end only when several readings in a row find nothing new, and during all of them:

- nothing on the page is loading, and there is no "try again" message
- no button offers more
- the page is scrolled to the bottom
- the number of rows has reached the total LinkedIn shows, when it shows one

It wants three such readings when there is a total to compare with, and six when there is none [[CP7](../server/automation/sync.js#L276-L300)]. Between steps it waits 2 to 5 seconds, and it takes at most 200 steps on a page.

Each list gets one of four words, which the Connections page shows after a sync:

| Word | Means |
|---|---|
| `complete` | read to the end, and every row understood |
| `partial` | read, but not to the end, or some rows were unclear |
| `unreadable` | nothing on the page looked like a row |
| `skipped` | not opened, because everyone had an answer already or the sync had ended |

`partial` is normal for Connections, because the app stops once it is past every invite.

## Which rows count

The app does not know LinkedIn's class names, which change often. It reads the page as a person would: a row is the part of the page around one link to a profile, and the words in it say what it is [[CP8](../server/automation/syncPage.js#L10-L31)].

| Page | A row counts when it has |
|---|---|
| Sent invitations | a button that starts with Withdraw |
| Connections | a "Connected on" date, or a Message button when no row on the page has a date |

A row with a Connect or Follow button is a suggestion, and is left out. A row is unclear when it says two things at once, when its button names somebody else, or when it has no sign of what it is. One unclear row is enough to hold back every No longer pending in that sync.

Two kinds of link need care. A mutual connection named in another person's row is not a row of their own. And a link like `/in/ACoAA...` has a code instead of a name, so it cannot be matched to anyone, and it makes its row unclear [[CP9](../server/automation/selectors.js#L314-L317)].

## What is saved

| Answer | Change to the person |
|---|---|
| Accepted | `status` becomes `accepted`, with `acceptedAt` |
| Still pending | `inviteState` becomes `pending` |
| No longer pending | `inviteState` becomes `not_pending`, and `status` stays `sent` |
| Could not be checked | nothing |

The first three also set `inviteCheckedAt`. A record is changed only while it is still Sent, so something you removed or changed during the sync is not touched [[CP10](../server/services/connectionSync.js#L147-L171)]. Accepted and still pending are saved at once. No longer pending is saved at the end, because only then is it certain.

LinkedIn shows the day somebody accepted but not the time. The app stores noon of that day and shows only the date.

The last result is kept in the settings, as counts and one sentence without names.

## How a sync ends

| End | Status | What is kept |
|---|---|---|
| Both pages were read, or everyone had an answer | `completed` | everything it found |
| You pressed Stop sync | `aborted` | accepted and pending so far |
| You closed the LinkedIn window | `aborted` | accepted and pending so far |
| A problem on LinkedIn | `failed` | accepted and pending so far |
| The results could not be saved | `failed` | what was saved before |
| Neither page could be read | `failed`, with `LAYOUT_NOT_RECOGNISED` | nothing changes |

Nobody is marked No longer pending by a sync that ended early. The LinkedIn window closes after a completed sync and stays open after any other end.

After a completed sync, the page shows how many rows it read on each list. Compare those numbers with the ones LinkedIn shows. If they are far apart, the sync missed something.

## What it cannot know

- **Why an invite is gone.** LinkedIn does not show it.
- **People you invited by hand.** Only people this app invited are in the list.
- **LinkedIn in another language.** The words above are English. If the page says that it is in another language, the sync stops reading it and changes nothing because of it.
- **How LinkedIn looks today.** The rules above have been tested on pages made for that, and so far not against a live account. If LinkedIn looks different, the sync should say that it could not read the pages, or leave people unchecked. After your first sync, open a few people and see whether the answers are right.

## What the tests cover

Four files run the real code in Chromium on pages made for them. [`automation_sync_reading.test.js`](../server/test/automation_sync_reading.test.js) and [`automation_sync_rows.test.js`](../server/test/automation_sync_rows.test.js) check which rows count, [`automation_sync_end_of_list.test.js`](../server/test/automation_sync_end_of_list.test.js) checks lists that load slowly or stop halfway, and [`api_sync.test.js`](../server/test/api_sync.test.js) checks what is saved. [`api_connections.test.js`](../server/test/api_connections.test.js) covers the list on the Connections page.
