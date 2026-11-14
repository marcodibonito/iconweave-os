# Episode 11 — The calendar: the first write

Planned length: about 10 minutes.

## Goal

By the end of the episode open deadlines appear on their own on a dedicated Google calendar, and every event written
is a recorded, repeatable and verifiable action.

## Optimized prompts

### Prompt 1 — From deadlines to events, through the ledger

Origin: request from the owner ("Yes, go ahead" on step 8), optimized with section 36 of the baseline, with the check
of the Google Calendar documentation and with the owner's four answers on calendar, direction, delegation and
reading. Carried out by an agent running the Opus 5.5 model.

```text
Connect Google Calendar: open deadlines become events on a dedicated calendar, written through the action ledger.

Context: this is the first time the system writes to an external service. So far Fatture in Cloud and the mailbox
were read only. The deadline list lives in the system and is authoritative; the calendar is a view. The Governor, the
Tool Gateway and the action ledger exist, with the idempotency key and the uncertain-outcome state, but no action
with an effect has ever gone through them.

Decisions by the owner:
- A dedicated calendar, created by the system: the permission asked of Google only covers calendars created by the
  app.
- Synchronisation goes only from the system to the calendar. An event moved or deleted by hand in Google is restored
  and reported.
- Deadline events, with no guests, are written by the administrative agent under an L1 delegation on the dedicated
  calendar only. An event with guests stays at level L2 and does not start.
- The system does not read personal appointments.

Technical decisions:
- Every write is an action evaluated by the Governor and carried out by the Tool Gateway: reservation in the ledger,
  call with no open transaction, outcome recorded.
- The event identifier is deterministic and derived from the deadline: retrying the same creation cannot produce two
  events.
- A timeout or a lost response leaves the action in an uncertain outcome. It is not retried: the event is read and
  the action is closed with that proof. Never a new key to get around the block.
- An open deadline has its event, all-day; if its date or title changes the event is updated; if it is closed or
  cancelled the event is cancelled.
- The calendar is created by the owner from their own terminal, with the consent command: it is not an agent action.
- No test calls the real service.

What to do:
1. The operations missing from the registry, updating and cancelling an event, with their tests.
2. The Google Calendar provider behind the Tool Gateway.
3. The pure rules: which event corresponds to a deadline and what must be created, updated or cancelled.
4. The synchronisation job in the worker, on demand and on a schedule, repeatable, with a log of every run and the
   state of every deadline.
5. The endpoints to start a synchronisation, see its outcome and the connection status.

Constraints: tests before code, including failure tests: timeout after sending, lost response, job delivered twice,
emergency stop halfway. Do not touch the interface. Report every rule you chose and what remains to be tried on the
real calendar.

Verification: typecheck, build, tests and database tests, with the real outcome.
```

### Prompt 2 — The calendar page

Origin: task derived from step 8 of the development order in `CLAUDE.md` and from `docs/design/stile-dashboard.md`.
Carried out by an agent running the Opus 5.5 model.

```text
Build the Calendar section of the interface: today it shows "Coming soon".

Context: the API exposes the connection status, the synchronisations and, for every deadline, whether its event is
written, to be written, in an uncertain outcome, restored after a manual change, or in error. The page shows only the
system's deadlines: personal appointments are not read.

What to do:
1. `/calendario`: a month view with open deadlines day by day, read from the deadline list; every deadline leads to
   its record and shows the state of its event.
2. Synchronisation: a button to synchronise now, the log of runs with outcome, counts and warnings.
3. Connection status, stated honestly: credentials not configured, permissions not granted with the exact list of
   what must be granted and a link to the agents page, emergency stop, ready.
4. What needs attention, highlighted: events in an uncertain outcome, with a link to the action in the ledger;
   events changed by hand in Google and restored; errors.
5. Home and menu: the Calendar entry is no longer "Coming soon".

Constraints: the deadline list is authoritative, and the page says so: to change a deadline you act in the system,
not in Google; no invented data; never credentials nor the real calendar identifier; Italian texts; no new library;
do not touch the API, the worker or the database: if something is missing, report it.

Verification: typecheck, build and tests; try it in the browser on a throwaway database, with the fake calendar.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:50 | Title, the Calendar page with "Coming soon" | For the first time the system writes outside |
| 0:50–2:10 | The four questions and the answers | Dedicated calendar, one direction, delegation with no guests |
| 2:10–3:30 | Prompt 1, the technical decisions | Reading can be wrong, writing can do damage |
| 3:30–5:00 | The identifier derived from the deadline, the test of the job delivered twice | Retrying cannot create two events |
| 5:00–6:40 | The timeout-after-sending test: uncertain outcome, then the read | No retry: verify, with proof |
| 6:40–7:30 | An event moved by hand in Google, the emergency stop halfway | The deadline list is authoritative |
| 7:30–9:10 | Prompt 2: month view, "To look at", synchronisations | The page tells the true state of every event |
| 9:10–10:00 | The assumptions to try on the real calendar, what comes next | Eight steps closed, three services connected |

## Full script

**Opening (0:00–0:50)**

Hi, welcome back. So far the system has only read: invoices, the mailbox. Today it writes. Open deadlines become
events on a Google calendar. It sounds small, but it is the most delicate step of the series: when you read, the
worst that can happen is wrong data. When you write, you can do the same thing twice, or not know whether you did it.

**Four questions (0:50–2:10)**

As always, decisions first. Which calendar? A dedicated one, created by the system: so the permission I give Google
only covers that calendar, not my appointments. Which direction? Only from the system to the calendar: the deadline
list is authoritative. Who writes? The administrative agent, under a delegation for events with no guests. And my
appointments? It does not read them.

An event with guests is an outbound communication: it requires my consent, and for now it does not start at all.

**The prompt (2:10–3:30)**

In the first prompt the technical decisions are all about failures. Every write is an action: the Governor evaluates
it, the Tool Gateway reserves it in the ledger, then calls the service with no open transaction, then records the
outcome. And the constraints ask for precise tests: timeout after sending, lost response, job delivered twice,
emergency stop halfway.

We described these tests in episode seven. Today they are really needed.

**An identifier that does not repeat (3:30–5:00)**

First mechanism. The event identifier is not chosen by Google: the system computes it, from the deadline. Same
deadline, same identifier. If for any reason the creation starts twice, the second one finds the event already
there.

Look at the test: the same job delivered twice, in parallel. In the end the fake calendar holds one event, and the
ledger one action.

**I do not know whether it happened (5:00–6:40)**

Second mechanism, the most important. I send the request, and the response does not arrive. Was the event created or
not? I do not know. And the temptation is to retry.

The system does not retry. The action goes into an uncertain outcome and that deadline stays put. At the next
synchronisation the system reads the event by identifier. It is there: it records the proof and closes the action as
successful. It is not there: it records that, and only then opens a new one. In no case does it invent a different
key to get around the block.

Read to know, instead of rewriting to be safe.

**The deadline list is authoritative (6:40–7:30)**

I move an event by hand in Google. At the next synchronisation it goes back to its day, and the page tells me: moved
by hand, restored. To change a deadline you act in the system.

And the emergency stop: I press it halfway through a synchronisation. The Governor denies the next action, the
synchronisation stops and says so.

**The page (7:30–9:10)**

The second prompt builds the page. The month view, with deadlines day by day. Every deadline tells the state of its
event: on the calendar, to be written, restored, error.

At the top there is "To look at". This is an uncertain outcome: it explains that the system does not retry, and takes
me to the action in the ledger. After the next synchronisation it disappears: one uncertain outcome cleared.

Then the synchronisations, with counts and warnings in words. And the connection status: which permissions are
missing, operation by operation, and where to grant them.

One detail: this deadline falls on 25 October, the day the clocks change. It is in the right column. There is a test
just for that, because one day too many or too few is a classic here.

**Closing (9:10–10:00)**

Today too I say it: no real calendar has been touched. The code makes four assumptions about how Google behaves,
written in the decision log, and they must be tried. I will run the first real synchronisation myself, after the
consent and the delegation.

With this episode the eight steps of the accounting area are closed: records, contracts, deadlines, invoices,
commissions, mailbox and calendar. In the next ones we go back to governance: the approval engine. See you soon.
