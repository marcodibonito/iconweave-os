# Episode 113 — The stopped worker

Expected length: about 10 minutes.

## Goal

By the end of the episode the interface says when the worker is not working: stopped since when, whether it stopped in an
orderly way or stopped giving signs of life, and what is waiting until it starts again. No external service: the state comes
from the database, the API reads it, the pages show it.

## Optimized prompts

### Prompt 1 — Stopped worker

Source: real database read on 2/1/2027. The worker stopped in an orderly way on 1/1/2027 at 01:46 and did not start again:
since then no reads, backups, notices or heartbeat, while the interface says nothing about it and Telegram cannot warn,
because the worker is the one that sends it. Chosen by the owner the same day. Baseline sections 7, 23, 24 and 25, rules 1,
3, 4 and 9.

```text
`worker_instances` (episode 65) has one row per start with the start, the last sign of life (`last_seen_at`, every 15 s) and
the orderly stop (`stopped_at`). The API never looks at it: with the worker off the dashboard looks fine, manual requests stay
queued without anyone saying so, and the Telegram notice cannot leave.

With deterministic code:
- one single pure rule, in core, on the worker state from the `worker_instances` rows and the time: `running` (an open
  instance whose last sign of life is within `WORKER_LOST_AFTER_MS`), `stopped` (the last instance closed in an orderly way,
  from `stopped_at`), `silent` (an open instance with no sign of life beyond the threshold: computer asleep or crashed
  process, they cannot be told apart and the text does not guess), `never` (no instance); with since when, the code version of
  the last instance, how many instances started in the last 24 hours; nothing saved;
- one single read in the database, used by the API; the table is a system table without `organization_id`: say so in the code
  as an open point for the SaaS and do not expose the host hash or the identifiers;
- `GET /api/v1/worker/status` under `OwnerSessionGuard` with the state, since when, the threshold, and for the session's
  organization the jobs waiting for the worker (counts only from our tables: imports, mail reads, syncs, backups, queued
  reports; do not read pg-boss internal tables); database down ⇒ 503 as always;
- interface: a band at the top of every reserved page when the state is not `running` (like the emergency stop one, read at
  every load, one read per request with React `cache`), with since when in words, what does not happen while it is stopped
  (reads, backups, Telegram notices, heartbeat, reports, approved consents that do not leave) and the command to run in your
  own terminal; a row in the Home "Da guardare"; the state in the `/impostazioni` summary; next to the buttons that queue a
  manual job ("Importa ora", "Leggi ora", "Sincronizza ora", "Copia adesso", "Chiedi un rapporto…") a note that it will stay
  queued until the worker starts again, without disabling them; with live updates the band disappears by itself when the
  worker starts again (a new domain event, topic `worker`, at start and stop, in the same transaction, with a migration if
  needed);
- no new Telegram notice: a stopped worker cannot send it, and the text says so.

Deterministic tests: the rule in every case (never started, running, orderly stop, silent beyond the threshold and on the
boundary, several instances, clock going back), the read and the API on PostgreSQL (counts only for the session's
organization, other organization excluded), the pages with the four states, the demo in `/anteprima-stile` also at 375 px.
```

## Outline

- 0:00 — The real case: the worker stopped since 1 January, and no page saying so.
- 1:15 — Why Telegram cannot help: the notice is sent by the worker itself.
- 2:15 — What we already know: one row per start, a sign of life every 15 seconds, the orderly stop.
- 3:15 — The pure rule: running, stopped, silent, never started; and why silence is not interpreted.
- 4:45 — The API: state, since when and the waiting jobs, only for the session's organization.
- 6:00 — The band on every page, the Home row, the note next to the buttons.
- 7:15 — The band that disappears by itself: an event at start and stop, migration 0087.
- 8:15 — A test broken by the calendar: the validity fixed at 31 December.
- 9:00 — What stays open.

## Full script

On the first of January, at one forty-six at night, the worker stopped. In an orderly way: it marked its stop and closed the
runs it had in hand, as we taught it. Then nobody started it again. For a day and a half no mail reads, no imports, no nightly
backups, no task heartbeat. And the dashboard looked fine.

We could have sent a Telegram notice, but there is a problem: the notice is sent by the worker. A stopped worker does not warn
that it is stopped. So the only place to say it is the interface, which reads the database through the API.

And the data is already there. Since episode sixty-five every worker start writes a row: when it started, the last sign of
life, renewed every fifteen seconds, and the orderly stop, if there was one. But nobody read them outside the worker.

Today's episode adds a pure rule that looks at those rows and the time and returns one of four states. Running, if there is an
open instance that gave signs of life within the one-minute threshold. Stopped, if the last instance closed in an orderly
way. Silent, if the last instance did not close but has been quiet beyond the threshold. And never started, if there is no
row at all.

The silent state deserves a word. It can mean the process crashed, or that the computer is asleep. The data cannot tell them
apart, and the text does not try to guess: it says the worker has given no sign of life since that moment, and that if the
computer was asleep it will resume by itself when it wakes up.

The API exposes the state at a new address, under the owner's session. Besides the state and since when, it counts the jobs
waiting for the worker: imports, mail reads, syncs, reports, backups, cleanups, and the consents already approved that have
not left yet. Counts only, and only for the session's organization. It never reads the queue's internal tables, and it does
not show the computer's identifier or hash.

In the interface the state shows up where it matters. A band at the top of every reserved page, under the emergency stop one,
saying since when the worker is stopped, what does not happen, which jobs are waiting and which command to run in your own
terminal. A row at the top of "Da guardare" on the Home and in Settings. And next to the buttons that queue a job, like
"Importa ora" or "Copia adesso", a note: the request will stay queued until the worker starts again. The buttons are not
disabled, because the request is still valid.

To make the band disappear by itself when the worker starts again, we needed an event. Domain events always have an
organization, and the instances table does not: the worker serves every organization. Migration zero eighty-seven adds the
worker topic and a trigger that, at start and at orderly stop, writes one event per organization, in the same transaction.
The heartbeat every fifteen seconds generates no events: it would only be noise.

While rerunning the tests a surprise came up: three tests of the offer sending were failing. Not because of the new code, but
because of the calendar. The test offer was valid until the thirty-first of December twenty twenty-six, and since the second
of January that date is in the past. We moved it far into the future, leaving as it is the test that wants an expired date on
purpose.

Two points stay open. The note about queued jobs is not yet in the report requests of the lead, deal and initiative pages. And
the return from silent to running, after a sleep, writes nothing, so it only shows at the next load. But the case of the first
of January, a worker stopped and never started again, you now see as soon as you open the dashboard.
