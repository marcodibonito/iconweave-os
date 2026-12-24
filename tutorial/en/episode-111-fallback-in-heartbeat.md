# Episode 111 — The heartbeat looks at the fallback too

Expected length: about 10 minutes.

## Goal

By the end of the episode the task heartbeat decides whether a call fits the spending caps by asking the same question the
model gate would ask: first the primary model, then the fallback. A task no longer stops (and no longer sends the alert)
when the primary does not fit but the fallback does.

## Optimised prompts

### Prompt 1 — Fallback in the heartbeat

Origin: open point of episode 94 ("the heartbeat only looks at the primary model, so it can stop (and alert) even if the
fallback would fit"), chosen by the owner on 24/12/2026 after reading the real database (today no agent has a fallback
assigned: the fix changes nothing until one is assigned). Baseline sections 6 and 26, rules 1, 3, 6 and 9.

```text
The task heartbeat (`packages/database/src/agent-task-heartbeat.ts`) checks the spending of an update with
`agentReportMaxCost`, which computes the maximum cost on the agent's PRIMARY entry only, then `decideBudget`. The model
gate instead tries the primary and then the fallback. So the heartbeat can skip a task with a spending reason
(`CALL_BUDGET_EXCEEDED`, `COST_NOT_COMPUTABLE`, `AGENT_BUDGET_TOO_LOW`, `BUDGET_EXHAUSTED`…) and send the stopped-heartbeat
alert even when the fallback would fit the caps. Scheduled reports already have the right rule, `checkReportSpending`
(episode 95).

Fix with deterministic code:
- the heartbeat uses the same rule as scheduled turns: entries in the gate's order (`decideModelCall`, primary then
  fallback), maximum cost of the `<agent>.task_update` task, `decideBudget` with the general caps and the agent's; one
  entry that fits is enough; none fits ⇒ the reason of the first, translated by `budgetSkipCode` as today; one shared
  rule, not a copy;
- the cap of a task opened by a delegation (`delegatedTaskCallFits`, episodes 80 and 86) is checked on the entry that
  fits; in the model gate check that the fallback respects the same cap before starting;
- no entry admitted (missing model, region, inactive agent) ⇒ today's reasons (`MODEL_NOT_ASSIGNED`, `AGENT_MISSING`);
  agent cap at zero ⇒ always `AGENT_BUDGET_REACHED`;
- the check under the lock at request time (`heartbeatMayRequest`) follows the same rule; the heartbeat's monthly
  estimate, if it uses the primary's cost, says so or is aligned (choose and explain);
- no reservation by the heartbeat, no real call, no migration unless needed.

Deterministic tests on PostgreSQL: primary above the per-call cap and fallback within ⇒ the task is not skipped and the
update is created; both above ⇒ skip with the primary's reason; without a fallback everything as before; delegated task
with the fallback above its cap ⇒ `TASK_BUDGET_REACHED`; agent cap at zero ⇒ `AGENT_BUDGET_REACHED`. UI only if a text
still says "primary model" where it is no longer true.
```

## Outline

- 0:00 — The point left open in episode 94: the heartbeat only looked at the primary model.
- 1:15 — What the model gate does: primary, then fallback.
- 2:30 — The case that did not add up: primary too expensive, fallback would fit, task stopped and a useless alert.
- 3:45 — One pure rule for the heartbeat and scheduled reports.
- 5:15 — Delegated tasks: the task cap applies to the entry that fits, and the gate already checked it.
- 6:45 — What stays the same: missing model, stopped agent, region refusals.
- 8:00 — The monthly estimate and the reason texts.
- 9:00 — In real use nothing changes today: no agent has a fallback. Open points.

## Full script

In episode 94 the task heartbeat learned to stop when spending does not fit, and to say why. We had left one open point:
to decide, it only looked at the agent's primary model.

The model gate, the part that actually makes the call, does not work that way. It tries the primary and, if it cannot,
moves to the fallback. So this could happen: the primary costs too much for the per-call cap, the fallback would fit, but
the heartbeat stopped anyway and an hour later sent the "heartbeat stopped" alert. An alert asking for something that is not
needed.

Scheduled reports already had the right rule, since episode 95. Instead of copying it, we pulled it out as one pure rule
used by both. It takes the entries in the gate's order, computes each one's maximum cost, and checks the general caps and
the agent's. One entry that fits is enough. If none fits, the reason is the first one's, which is what the owner has to fix
first.

Then the tasks opened by a delegation, which have a cap of their own. The cap is checked on the entry that would really be
used. And we checked the gate: it already checked the task cap on every attempt, fallback included, with a database trigger
too. Nothing to change there, just one more test: primary above the task cap, the gate denies it without calling and only
the fallback starts.

What is not spending stays as it was: model not assigned, inactive agent, agent cap at zero. Region refusals are still
judged on the primary only; that choice is to be confirmed.

The heartbeat's monthly estimate now uses the cost of the entry the heartbeat would use right now. And the reason texts no
longer say "choose a cheaper primary model"; they talk about primary and fallback.

An honest note: today no agent has a fallback assigned, so in real use nothing changes until one is assigned. Two open
points remain: a fallback whose route is not configured in the worker, and an update that tries primary and fallback and
pays for both.
