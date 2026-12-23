# Episode 107 — The Mac that sleeps halfway

Expected length: about 10 minutes.

## Goal

By the end of the episode the worker knows when the computer fell asleep during a job. An attempt interrupted by sleep
does not count among the three allowed, does not send the failure notice, and is retried once the computer is really
awake. Scheduled jobs no longer start during wake-ups that last a few seconds.

## Optimized prompts

### Prompt 1 — Reads and the Mac's sleep

Origin: the owner's request ("Reads and the Mac's sleep", 23/12/2026), after reading the real database and the Mac's
sleep log (`pmset -g log`). This morning the scheduled Fatture in Cloud read failed three times in a row with `TIMEOUT`,
at 07:23, 08:26 and 08:48. Each attempt lasted 5 to 18 minutes instead of the usual 4–8 seconds. The Mac was on battery
and asleep: it woke for 2–3 seconds about every 17 minutes ("DarkWake"), long enough for the worker to start a read but
not to finish it. At the third attempt the morning turn closed and the owner received the `import_failed` notice, which
was false: the service was working. Mail and calendar, which are shorter, went fine. Baseline sections 13, 22, 23 and
24, rules 1, 3, 4 and 9.

```text
The worker runs on a laptop that sleeps at night and on battery, with very short system wake-ups. Today a scheduled
attempt that sleep interrupts ends `TIMEOUT` or `NETWORK`, counts among the turn's three attempts and sends the failure
notice.

Do two things, with deterministic code:

1. Computer presence. The worker measures in memory how long it has been awake without interruption. Either a periodic
   round compares wall-clock time with a monotonic clock (which on the Mac stops during sleep), or a gap between two
   rounds much longer than the interval means the computer slept. Keep one pure rule in core and one object in the
   worker, reused by the Notifier in place of its current measure.
   These scheduled jobs start only if the computer has been awake for at least a proposed threshold (much longer than the
   few seconds of a system wake-up):
   - the scheduled reads (Fatture in Cloud, mail, calendar);
   - the scheduled backup copy and restore test;
   - the retention cleanup;
   - the task heartbeat;
   - the scheduled reports.

   Manual requests always start.
2. Attempt interrupted by sleep. During a run the worker knows whether the computer slept: real time much longer than
   working time, with a proposed threshold. If the outcome would be a transient error, the run is closed with a new code
   that says so. That code:
   - does not count among the turn's attempts;
   - opens no Telegram notice;
   - is not a connection refusal.

   The turn is retried once the computer has again been awake long enough. A certain error (missing permission, refused
   credentials) stays what it is. This holds for imports, mail, calendar and backups. Never a new attempt inside the same
   run, never a new key for a ledger action.

A migration allows the new code in the CHECKs of the runs and the notifications. The exhaustive code classifications
(attempts, connection refusals, notices) decide it at compile time.

Tests use an injected clock and presence and cover:
- a short wake-up that starts nothing;
- sleep during a read;
- a certain error during sleep;
- a manual request;
- the Notifier.

The read, sync and backup pages say "Interrupted by the computer's sleep" and that it retries by itself. Demo in
`/anteprima-stile`.
```

## Outline

- 0:00 — The problem: three failed invoice reads this morning and a false alert.
- 1:15 — The Mac's sleep log: two-second wake-ups every seventeen minutes.
- 2:30 — How to tell the computer slept: the gap between two samples.
- 3:45 — Scheduled jobs wait for three minutes of real wakefulness; manual ones don't.
- 5:00 — The new code "interrupted by sleep": it doesn't count, doesn't alert, and is retried.
- 6:30 — What doesn't change: certain errors, the action ledger, reconciliation.
- 7:30 — Migration 0085 and a backup that can be retried the same day.
- 8:30 — The pages: the neutral pill and the sentence that explains it.
- 9:15 — Open points and values to confirm.

## Full script

This morning I got a Telegram alert: the invoice read from Fatture in Cloud had failed. I looked in the database: three
attempts, at 7:23, 8:26 and 8:48, all ended with "timeout". A read usually takes four to eight seconds. These lasted
five to eighteen minutes.

The service was working. The problem was my Mac. The sleep log shows it clearly: it was on battery, asleep, and about
every seventeen minutes it woke by itself for two or three seconds, a so-called dark wake. The worker noticed, saw that
the morning read was due and started it. Then the computer fell asleep again, and at the next wake-up the timeout fired.
Three times like that, and the turn closed: today's invoices won't be read again by themselves until tomorrow, and I got
an alarm that meant nothing.

In this episode the worker learns to recognise the computer's sleep.

First: how do we tell it slept? The worker takes a sample of the time every fifteen seconds. If more than sixty seconds
pass between two samples, the timer couldn't fire: the computer was asleep. I also checked Node's monotonic clock: on
this Mac it keeps running during sleep, so on its own it isn't enough. The rule that matters is the gap between samples;
the difference between the two clocks stays as a second safety net.

Second: scheduled jobs start only when the computer has been awake for at least three minutes. A dark wake lasts two
seconds, so it no longer starts anything: no reads, no backups, no cleanup, no heartbeat, no scheduled reports. If I click
"Import now" or "Copy now" myself, the job always starts.

Third: if a run ends with a transient error, such as a timeout or the network, and the computer slept in the meantime,
the run is closed with a new code: interrupted by sleep. This code doesn't count among the three attempts, doesn't send
the alert and doesn't say the connection needs renewing. The turn is retried as soon as the computer is really awake.

What doesn't change: a certain error stays what it is. If Google refuses the credentials during sleep, it stays a
refusal, and the alert arrives. And the action ledger doesn't change course: an uncertain outcome stays uncertain and is
reconciled with proof, never a new key.

Migration 0085 allows the new code in the four run tables and rebuilds the index of scheduled backups, so a copy
interrupted by sleep can be retried the same day.

The pages for imports, mail reads, calendar syncs and backups show a neutral pill, "Interrupted by sleep", and a sentence
explaining that it retries by itself.

Open points remain: a sleep long enough to expire the lease still counts as an attempt, and after every worker restart
there are three minutes to wait. The three minutes and sixty seconds are proposed values, to be confirmed.
