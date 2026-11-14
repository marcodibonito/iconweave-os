# Episode 12 — The first real runs

Planned length: about 10 minutes.

## Goal

By the end of the episode the mailbox and the calendar have talked to the real services for the first time, and the
defects that tests against fake services could not see are fixed, each with its own test.

## Optimized prompts

### Prompt 1 — The search with no results, and why messages are discarded

Origin: first real read of the mailbox started by the owner on 14/11/2026 ("I granted the permissions and started the
sync and the read"); defect diagnosed in review from the audit log. Run by an agent on the Opus 5.5 model.

```text
Fix the mailbox read: a search with no results currently makes the read fail.

Context: on the first run against the real mailbox, the lead read went through 48 messages and ended well. The next
three reads (F24 twice, leads once over a one-day window) failed in under half a second with "Gmail response not
readable": a single request, the list one. What separates the run that worked from the ones that failed is that the
failed searches had no results. Starting hypothesis: when only some fields are requested and there is nothing to
return, Gmail answers 200 with an empty body, which is not JSON. The fake service in the tests always answered with an
object.

Also: of the 48 messages read, 48 were discarded and none became a candidate. That may be right, but today there is
no way to tell: only the total of discarded messages is kept.

What to do:
1. Message list: a 200 response with an empty body is a page with no messages, not an error. This applies to the list
   only: for a message or an attachment an empty body is still an error. Also ask Gmail for the result estimate field,
   so the response is not left empty.
2. When a response cannot be read, the error message says how many bytes it had, and nothing else about its content.
3. The fake service in the tests learns to answer with an empty body, and the tests cover: empty list on the first
   page, lead and F24 reads that end well with zero messages, an empty body on a message that is still an error.
4. Discards are counted by reason: at the end of a read an informational notice reports how many messages were
   discarded for each reason in the rules. Numbers only: no sender, no subject. The reads page shows it in words.

Constraints: tests before code; no call to the real service; no schema change if the list of notices is enough; the
discard rules do not change.

Verification: typecheck, build, tests and database tests, with the real outcome.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:50 | Title, the three pages marked "never tried on the real thing" | Ready code does not mean tested code |
| 0:50–2:20 | Google console: project, permission, client; the two consent commands | Secrets are typed in the terminal, never in chat |
| 2:20–3:30 | Settings: permissions granted with a reason and evidence | Every permission has a written reason |
| 3:30–5:10 | First mailbox read: one success, three failures; the audit log | The fake service always answered with something |
| 5:10–6:30 | Prompt 1, the new tests, the read that now ends well | A stated hypothesis, a fix that holds either way |
| 6:30–8:00 | Sync now: 100 events, the resume, 28 more; Google Calendar | The first write, on the first try |
| 8:00–9:10 | Deleted event, moved event, closed deadline | The deadline schedule is the source of truth, and proves it |
| 9:10–10:00 | What stays open, what comes next | You also write down what you do not know |

## Full script

**Opening (0:00–0:50)**

Hi, welcome back. I ended the last few episodes with the same sentence: this code has never talked to the real
service. Today it does. I connect the mailbox and the calendar, start the first runs, and we watch what happens. I
will tell you the result up front: one thing worked on the first try, another did not.

**The connection (0:50–2:20)**

First my own work, the part the assistant cannot do. In the Google console I create a project, enable the two APIs and
add one permission for each: read-only for the mailbox, and for the calendar the permission that only covers calendars
created by the app. Then I create a client and copy its ID and secret into the settings file.

Look where I type them: in my editor, not in the chat. And I give consent with two commands in my own terminal. The
command writes the token into the file and does not show it. If a secret ends up in chat, it has to be replaced.

**The permissions (2:20–3:30)**

Connecting is not enough. The agents have no permission until I grant it. From the settings page I grant eight
permissions: five for the calendar, three for the mailbox. For each one the system asks for a reason and for evidence,
meaning what I am basing the decision on. It is not paperwork: in six months I will want to know why that permission
exists, and it will be written there, with no way to edit it.

**The mailbox fails (3:30–5:10)**

I start the mailbox read. The first one goes well: forty-eight messages read. The next three fail in under half a
second, with "Gmail response not readable".

The assistant does not guess: it looks at the audit log. Each failed read made a single request, the message list.
And what do the three failures have in common? They searched a window with nothing in it. When there is nothing to
return, Gmail answers with an empty body. Our fake service, in the tests, always answered with an object. More
than a thousand green tests, and none of them could see this case.

**The fix (5:10–6:30)**

The prompt says three things. First: this is a hypothesis, and it says so, because nobody can query Gmail to confirm
it. So the fix has to hold either way. Second: the fake service learns to answer with an empty body, and the new tests
fail before the fix. Third: if a response cannot be read, the error says how many characters it had. Only the number,
never the content: next time we will know at once where to look.

I run it again: both reads end well, with zero messages. And zero is the right answer.

**The calendar writes (6:30–8:00)**

Now the delicate part. I press "Sync now". One hundred events in a minute, then the system stops: that is the cap on
writes per run. It queues the resume by itself, which writes the other twenty-eight and finds the first hundred
already in place. One hundred and twenty-eight deadlines, one hundred and twenty-eight events, one hundred and
twenty-eight actions in the ledger, each one approved by the Governor.

I open Google Calendar: all-day events, on the right day, with no guests. The system's first write to an external
service worked on the first try. That is not luck: it is the work of episodes seven and eleven.

**The schedule is the source of truth (8:00–9:10)**

Now I try to break something. I delete an event by hand and sync: it comes back, and it is flagged among the things to
look at. I move it to another day and sync: it goes back to its place. I close a deadline in the schedule: its event
disappears. The calendar is a view; the truth lives in the system.

**Closing (9:10–10:00)**

What stays open, because it has to be said. I do not know why the forty-eight messages were discarded: the count by
reason came afterwards. No F24 was found, and the recognition still has to be tuned on a real F24. And the Google
consent, as it stands, expires in seven days.

All of this is written in the decision log, including what we do not know. With the eight steps closed and three
services connected, in the next episode we go back to the heart of the system: approvals. See you soon.
