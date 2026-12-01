# Episode 65 — Recovery after a crash

Expected length: about 10 minutes.

## Goal

By the end of the episode a piece of work interrupted by a worker restart no longer hangs for minutes: it closes at once
as «interrupted», with the reason. The owner finds it in an «Interrupted work» view that says who picks it up, which
effect may already have happened and what to do, and requests it again with one click. Local models, which are slower,
have their own timings. And an automated test proves that the emergency stop triggered during a remote call starts
nothing new and leaves the in-flight call to be reconciled.

## Optimised prompts

### Prompt 1 — Interrupted work, recovery and stop during a call

Source: problem observed on the real system on 30/11/2026 (the CEO's proposals interrupted by the worker restart after a
migration, closed only after eight minutes as `LEASE_EXPIRED`); baseline section 7 («every interrupted task must state
who takes it over, which effect may already have happened»), section 27 (T05, T12, T16), section 28 (gates G1 and G5);
the owner's choice of 30/11/2026: «Sì, ripresa».

> The owner no longer wants to discover by chance a piece of work left half done: an interruption is visible at once,
> explained in words and resumed only on his request. No automatic resumption of an external effect: rules 4 and 7 stay
> as they are.
>
> 1. **Worker instances** (migration 0063).
>    - Table `worker_instances`: random identifier per start, start time, last heartbeat (every 15 seconds), time of an
>      orderly stop, code version. Rows are append-only, only heartbeat and stop are updated.
>    - The runs taken over (agent reports, comparisons, backups, imports, mail readings, calendar syncs) record the
>      instance that took them.
> 2. **Immediate closing.**
>    - On an orderly stop (`SIGTERM`, `SIGINT`) the worker marks its instance as stopped and closes as `failed` with the
>      code `WORKER_STOPPED` the runs it had in progress, in the same transaction.
>    - At start and on every check round, the runs of an instance without a heartbeat for over 60 seconds (crash) close
>      with `WORKER_LOST`. The lease stays as the last safety net.
>    - A model call left open stays recorded as started, with the spending cap reservation: we do not pretend it was free.
>    - External actions (action ledger) do not change path: an uncertain outcome stays `UNKNOWN` and is reconciled with
>      proof, never executed again.
> 3. **Timings per route.** Pure rules in core: call timeout and report lease per model route (LM Studio longer than the
>    network APIs), always with the lease longer than the timeout; the preflight states them.
> 4. **«Interrupted work» view.**
>    - API `GET /interrupted-work` (pages, filters by kind and state): for each run interrupted in the last 30 days kind,
>      subject, when and why, who picks it up (the owner, or the automatic round for scheduled ones), the possible effect
>      in words (none for reads, model cost perhaps charged, uncertain external effect to reconcile with the link to the
>      ledger entry) and whether it has already been resumed.
>    - «Chiedi di nuovo» for an interrupted report: a new report with the same task and subject, on the usual path
>      (preflight, spending cap); never an automatic second attempt.
>    - Interface: thirteenth Settings tab «Ripresa», link from the ledger and from report pages; a line in the Home's «Da
>      guardare» for interrupted work not yet resumed; demos in `/anteprima-stile`, also at 375 px.
> 5. **Gates.** In G1 «Recovery after crash» becomes system evidence: no interrupted work without an outcome for over 24
>    hours in the last 30 days (not assessable without interruptions). G5's «kill switch during a remote call» stays an
>    attestation, with the link to the automated test.
> 6. **Tests.**
>    - T05 and T12: worker stopped halfway through a report, a backup and an import ⇒ immediate closing, no new call,
>      spending reservation kept; instance without heartbeat ⇒ `WORKER_LOST`; two workers contending for the same run ⇒ a
>      single outcome.
>    - T16: emergency stop activated while the fake provider holds a call open ⇒ no new action starts, the in-flight call
>      closes with its real outcome or stays `UNKNOWN` to reconcile, never executed again.
>    - «Chiedi di nuovo»: new report, the old one stays as it is.

## Outline

- **0:00 – 1:00** The real case: the CEO's proposals stuck for eight minutes after a worker restart.
- **1:00 – 3:00** Worker instances: an identity per start, a heartbeat every 15 seconds, the orderly stop that closes its own
  work at once, the worker lost after 60 seconds of silence.
- **3:00 – 4:30** What we do not do: no new call, the reserved spend stays, external actions stay uncertain until proven.
- **4:30 – 5:30** Timings per route: LM Studio more patient than the network APIs.
- **5:30 – 8:00** The «Ripresa» tab: why, who picks it up, which effect may have happened, «Chiedi di nuovo».
- **8:00 – 10:00** Gate G1 measures recovery, the T16 test of the stop during a call, and a table that does not scroll
  sideways.

## Full script

This morning it really happened. The owner asks the CEO for proposals, the worker takes the job and calls the local
model; a minute later the worker restarts for a migration. The report stays «in preparation» for eight minutes, until the
periodic check notices the time is up. No harm done, but a bad feeling: stuck work that nobody sees. The baseline says it
clearly: every interrupted piece of work must say who picks it up and which effect may already have happened.

The fix starts from a simple idea: the worker needs an identity. At every start it registers with a random identifier and
gives a heartbeat every fifteen seconds. Every job it takes carries that identity. When the worker stops in an orderly way,
before shutting down the queue it closes as «interrupted by restart» everything it had in hand. If it crashes instead, the
first check that sees an instance silent for over a minute closes its work as «lost». The old lease stays as the last
safety net.

Just as important is what we do not do. No new call will start by itself: a second attempt would be a second cost. The model
call left open stays in the log with its spending cap reservation, because we do not know whether the provider charged it.
And external actions do not change path: an uncertain outcome stays uncertain, and is closed with the verification or with
proof, never by running it again.

Then timings. A local model on a Mac is slower than a network API, so each route has its own timeout and lease: two minutes
on the network, ten minutes for LM Studio, with a lease always longer than twice the timeout. The check before requesting a
report says it in words.

In Settings the thirteenth tab arrives, «Ripresa». For each interrupted piece of work it says when and why, who picks it up,
the owner or the next scheduled run, and which effect may have happened: none for a read, a possible cost for a model call, a
possible external effect to reconcile. For a report there is «Chiedi di nuovo»: it creates a new report, with the same task
and the same subject, and the old one stays as it is. Two racing clicks produce a single resumption.

Finally the gates. In G1 recovery after a crash is no longer a box to attest: the system checks that in the last thirty days
no interrupted work stayed open for more than a day. And an automated test, T16, activates the emergency stop while a call is
in flight: the call closes with its real outcome, and the next one is denied without even going to the network. A last note
from the browser: the interrupted work table, at a thousand pixels, scrolled sideways; now it switches to cards earlier, like
the tasks one.
