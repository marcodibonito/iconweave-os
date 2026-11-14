# Episode 11 — The calendar: the first write

Planned length: about 10 minutes. **In progress**: the outline and the full script are written when the work is done.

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

To be written when the episode is complete.

## Full script

To be written when the episode is complete.
