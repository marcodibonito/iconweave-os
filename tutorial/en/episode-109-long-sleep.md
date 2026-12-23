# Episode 109 — The long sleep and the granted time

Expected length: about 10 minutes.

## Goal

By the end of the episode a read or a backup that the worker closes as abandoned because the computer slept for a long time
no longer counts as a failed attempt and no longer sends the alert: it closes as "interrupted by sleep" and is retried once
awake. Real abandonments (worker stopped or lost) stay as they always were.

## Optimized prompts

### Prompt 1 — Long sleep and lease

Origin: open point from episode 107 ("a sleep that makes the lease expire, `INTERNAL`, `LEASE_EXPIRED`, `WORKER_LOST`, still
counts as an attempt"), chosen by the owner on 23/12/2026 after reading the real database. Baseline sections 7, 13, 22, 23
and 24, rules 1, 3, 4 and 9.

```text
The worker runs on a laptop that sleeps. Episode 107 introduced `SYSTEM_SLEPT` for a run that ends with a transient error
after a sleep. Still uncovered is the case where the sleep is so long that the run is closed another way before it finishes
by itself:
- imports, mail and calendar runs left `running`, closed by `closeAbandoned` as `INTERNAL`;
- backups and restore tests closed `LEASE_EXPIRED` by the expiry round;
- runs closed `WORKER_LOST` because the instance heartbeat stopped during sleep.
These codes count among the turn's attempts and open the failure alert.

Fix it with deterministic code and the shared presence (`SystemPresence`):
- presence remembers the instants of the sleeps seen since the instance started (in memory, capped);
- when the SAME process that owns the run (same worker instance) closes it as abandoned or with an expired lease, and a sleep
  falls between the claim and now, it closes it `SYSTEM_SLEPT` instead of the old code; the expiry round does not close a run
  of its own instance while the computer has just woken up (it waits until it has been awake long enough);
- an instance that is not its own (restart, another process) is treated as today: without proof of sleep, never guess;
- an instance that notices on waking that its own heartbeat stopped for more than 60 s does not declare its own runs lost:
  another instance would do that, not itself;
- no new attempt inside the run, no new key, action ledger unchanged.

If needed, a migration allows the new transitions in the database (e.g. `SYSTEM_SLEPT` where the guard today only accepts
`LEASE_EXPIRED`). Tests with injected clocks and presence: long sleep during a read closed as abandoned ⇒ `SYSTEM_SLEPT`,
doesn't count, no alert, turn retried once awake; backup with expired lease after a sleep ⇒ `SYSTEM_SLEPT` and copy retried
the same day; worker really restarted ⇒ old codes; run of another instance ⇒ old codes.
```

## Outline

- 0:00 — The case left from 107: a sleep so long that the job is closed before it finishes.
- 1:30 — What happens today, step by step, to a read and a backup with twenty minutes of sleep.
- 3:30 — The worker never declares itself lost: already true, now tested.
- 4:30 — Presence remembers when it slept.
- 5:30 — Reads: a stalled row of its own instance after a sleep closes as "interrupted by sleep".
- 7:00 — Backups: wait three minutes of wakefulness so the lease renews by itself.
- 8:15 — What stays as before: other processes and real restarts.
- 9:15 — Open points.

## Full script

In episode 107 the worker learned to recognise the Mac's sleep: an attempt that ends with a transient error after a sleep
doesn't count and doesn't alert. One case was left uncovered: a sleep so long that the job doesn't finish by itself but is
closed by another part of the system.

Before writing code we reconstructed what happens today. An invoice read that falls asleep halfway stays "running" with its
sign of life frozen. When the next read arrives, the worker finds it and closes it as abandoned: internal error, an attempt
that counts. And if it was the third, the turn closed. For backups it's worse: a backup has a granted time of ten minutes,
renewed every minute. After twenty minutes of sleep it has always expired, and on waking the expiry round and the renewal
start together: if the round wins, the copy is thrown away and the alert arrives.

Good news: the worker never declares its own runs lost. It already did this right; now there's a test.

The fix: presence remembers the moments the computer slept, the last hundred. When the worker closes one of its own stalled
reads and finds a sleep after its last sign of life, it closes it as interrupted by sleep: it doesn't count, doesn't alert,
and the turn is retried once awake.

For backups the worker waits three minutes of wakefulness before closing one of its own expired copies: meanwhile the renewal
restarts and the copy can finish. If it's really stuck and there was a sleep, it closes as interrupted by sleep and is retried
the same day.

What stays as before: the work of another process, or of a worker really restarted, closes with the usual codes. Another
process's sleep can't be known, and we don't guess it from the times in the database.

One open point remains: if the sleep exceeds the time granted by the queue, the same read can restart twice in the same
process. It was already like that, and reads can be repeated.
