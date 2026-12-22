# Episode 106 — The call that never ends

Expected length: about 10 minutes.

## Goal

By the end of the episode no model call stays "in progress" forever. When the report it belongs to has ended, or when it
belongs to nothing and is too old, the call is closed as interrupted. It is charged its whole reservation, with no new
call and no retry.

## Optimized prompts

### Prompt 1 — Calls left open

Origin: the owner's request ("Calls left open", 22/12/2026), after reading the real database. Two `model_calls` rows have
been `started` for weeks. One is a `ceo.task_planning` call from 30/11/2026 with no linked report, because it was born
before migration 0067. The other is an `rnd.task_update` call from 18/12/2026 whose report was closed `failed`
`WORKER_STOPPED`: the worker had stopped during the call. Today they reserve €0 because the model is local. On a paid
model they would keep their month's spending cap occupied, and they stay "in progress" in the call log and "still
reserved" in the outcome summary and the agents' cost. Baseline sections 7, 23 and 26, rules 1, 4 and 6.

```text
A `model_calls` row is born `started` and only the `ModelGateway` closes it, when the call returns. If the worker stops
during the call (shutdown, crash, expired lease), the row stays `started` forever, even when its report has already been
closed `WORKER_STOPPED`, `WORKER_LOST` or `LEASE_EXPIRED`.

Close these rows with deterministic code, never with a new call or a second attempt:

1. When the linked report (`agent_report_id`) is no longer `queued` or `running`, or the linked comparison row has
   ended, the `started` call is closed `failed` with a new code saying it was interrupted. Do it in the same transaction
   that closes the report, so it holds for every closing path.
2. A call with no report and no comparison row, `started` for longer than a proposed threshold well beyond the longest
   lease (LM Studio), is closed the same way by a periodic worker round, which also closes the old rows already left open.
3. An interrupted call is an uncertain outcome with no tokens: it is charged its whole reservation, as the rule already
   in force for uncertain outcomes says, so the spending cap does not widen.
4. If the real call returns after the row was closed, the `ModelGateway` does not throw and does not rewrite the row: the
   close is a compare-and-set, and whoever arrives second says so in the log, with no data.

The database enforces it (allowed code, no close without the conditions, no reopening) and a test covers every path: a
report closed by each of its paths, a comparison, an ownerless call, a call that returns late, another organization's
row. The call log, the call page, the agents' cost and the outcome summary say "interrupted" in words and how much was
charged. Demo in `/anteprima-stile`.
```

## Outline

- **0:00 – 1:30** Two calls "in progress" for weeks.
- **1:30 – 3:00** Why nobody closed them.
- **3:00 – 5:00** Closing them together with the work they belong to.
- **5:00 – 6:30** Ownerless calls and the two-hour threshold.
- **6:30 – 8:00** What an interrupted call costs.
- **8:00 – 10:00** The call that comes back late, and what the pages show.

## Full script

This morning I read the model call log. Two rows say "in progress". One is from 30 November, the other from 18 December. A
model call lasts seconds, a few minutes at most. These have been in progress for weeks.

What happened? The worker stopped while it was waiting for the model's answer. The 18 December one belongs to an update
of the research agent, and that report was closed properly: "failed, worker stopped". The report was. The call wasn't.

Because one thing only closes a call's row: the model gateway, when the answer comes back. If the answer never comes
back, because the process waiting for it is gone, the row stays open forever.

Today it costs nothing: the model runs on my Mac and the reservation is zero euros. But with a paid model every call
reserves its maximum cost against the spending cap, and a reservation that never closes stays there. And in the agents'
cost and the outcome summary those calls show up as "still reserved".

The fix has three pieces. The first: when a report ends, in any way, its calls still open are closed as interrupted, in
the same transaction. I put it in the database, with a trigger, so it holds for every closing path: the normal outcome,
the stopped worker, the lost worker, the expired lease, the expired queue, the cancelled chain. No path can forget it. The
same holds for model comparison rows.

The second piece is ownerless calls. The 30 November one was born before calls knew which report they belong to. For
these there is a worker round, every five minutes: an ownerless call open for more than two hours is closed. Two hours
because the longest call we allow, the one with the local model, has a twenty-two-minute lease. Two hours is well beyond
that: if a call has been open for two hours, nobody is waiting for it anymore. It's a proposed value, to be confirmed. The
same round also closes the old rows, the ones left open before today.

Third piece: what an interrupted call costs. We don't know how many tokens it used; maybe the model answered and nobody
read the answer. The rule already existed for uncertain outcomes: charge the whole reservation. That way the spending cap
never widens. Before, the row counted as reserved; after, it counts as spent, and the number is the same.

And the database enforces it. A call can be closed as interrupted only if its work has ended, or if it has been ownerless
for more than two hours. Never before. And a closed call is never reopened.

One case is left: the call that comes back late. The lease expires, the report is closed, the call is closed as
interrupted. And then, a minute later, the model answers. The gateway tries to close the row and finds it already closed.
Before, it would have thrown an error. Now it doesn't rewrite, doesn't throw, writes one log line with just the id and
treats the outcome as uncertain. It doesn't even try the fallback model: the work is already closed.

That means an answer that arrives late is lost, and the full reservation is charged even if the real cost was lower. It's
a choice: better to pay a bit more than to have two versions of the same call.

In the pages the call says "Interrupted", with how much was charged. The agents' cost and the outcome summary say "of
which two calls interrupted". And the two real rows, once I apply the migration, will close at the worker's first round.
