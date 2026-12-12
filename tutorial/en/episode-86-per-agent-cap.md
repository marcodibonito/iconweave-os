# Episode 86 — A spending cap for each agent

Expected length: about 10 minutes.

## Goal

By the end of the episode the owner can give each agent a monthly spending cap for models, inside the company's overall
cap. When an agent reaches its own cap it stops by itself, and the others keep working. This is how an agent-run company
keeps costs under control department by department, without one overly busy agent eating everyone's budget.

## Optimised prompts

### Prompt 1 — The monthly cap per agent

Origin: the owner's choice of 12/12/2026 ("Per-agent spending cap", after the question about what is missing for
Paperclip-like autonomy); baseline sections 6, 26 and 31 ("Costs that cannot be attributed", budget), decision D06
(spending cap, option B), rules 1, 6, 9 and 11.

> Today the model spending cap (`model_budget_versions`, 18/11/2026) applies to the whole company: month, day and call.
> Add an optional monthly cap for each agent (`ceo`, `cfo`, `cmo`, `cto`, `rnd`).
>
> 1. **The data**: append-only versions per company and agent, in sequence, with the monthly cap in euro (0 is allowed
>    and stops the agent; or no cap of its own, so only the overall cap applies), a mandatory reason, the author and an
>    audit event in the same transaction. No proposed value and nothing applied by itself: without a version the agent
>    only has the overall cap, as today.
> 2. **The rule**: a pure decision with a new code, agent cap exceeded, computed on spent plus reserved for the agent's
>    calls in the Rome month plus the call's maximum cost, with the same exact cents as the overall cap. The overall cap
>    always holds: a higher agent cap does not widen it. Model comparisons belong to no agent and do not count.
> 3. **Where it applies**: in the model gateway, under the same lock as the overall cap (denied ⇒ a `denied` row, no
>    network, the fallback tries with the same rules); again in the database with a trigger; in the preflight of
>    reports, commercial chains and comparisons; in the heartbeat and report schedules, which skip with the reason
>    instead of calling.
> 4. **Alerts**: Telegram at 80% and 100% of the agent's cap in the switchable spending group, fixed text with only the
>    agent's name and the percentages, never model text.
> 5. **Interface**: in `/impostazioni/modelli/spesa` a "Cap per agent" section with spent, reserved, remaining and a bar
>    per agent, a change with a confirmation that says whether the cap goes up or down and a warning when it exceeds the
>    overall one, the version history; the blocking reason in words on disabled requests; a row in the Home "To look
>    at" when an agent is at 80% or stopped; a demo in `/anteprima-stile`.
> 6. **Tests**: pure rules, database constraints and triggers with concurrent calls, the model gateway, heartbeat and
>    schedules, API and interface, isolation between companies.

## Outline

- **0:00 – 1:30** The problem: one cap for the whole company and agents that work on their own.
- **1:30 – 3:00** The data: append-only versions per agent, "no cap of its own" and a zero cap.
- **3:00 – 5:00** The rule: overall caps first, then the agent's, in exact cents.
- **5:00 – 6:30** Two defences: the model gateway and the database trigger, under the same lock.
- **6:30 – 8:00** What happens when an agent reaches its cap: heartbeat, schedules, chains and alerts.
- **8:00 – 10:00** The spending page: caps per agent, confirmations and the row on the Home page.

## Full script

Until today Iconweave OS had a single spending cap for models: the company's, with a limit per month, per day and per
call. That was fine when every call started from a click by the owner. Now agents also work on their own: the task
heartbeat, scheduled reports, commercial chains. With a single cap, one very busy agent can eat everyone's budget, and
the next day the CFO can no longer write its review because the CMO has already spent it all. Today we give each agent a
cap of its own.

Let's start with the data. There is a new table, `agent_budget_versions`. For each company and each agent, the CEO, the
CFO, the CMO, the CTO and R&D, the owner writes a version of the monthly cap, with a reason. Versions are in sequence and
append-only: they are never changed or deleted, so the history stays. The cap has two special values. The first is "no
cap of its own": the agent only has the overall cap, exactly as before. The second is zero, which stops the agent, even
on the free models running on the Mac. There is no proposed value: until the owner writes a cap, nothing changes.

Then the rule. When an agent is about to call a model, the code works out the call's maximum possible cost and reserves
it. First it checks the overall caps: per call, per month and per day. Only if those allow it does it look at the agent's
cap: how much it has already spent in the Rome month, how much it has reserved on calls still open, plus the new
reservation. If that goes over the cap, the call is denied with a new code, `BUDGET_AGENT_MONTH_EXCEEDED`. All in exact
cents, with integers, no surprise rounding. And one important point: an agent cap higher than the overall cap widens
nothing, because the overall cap is always checked first.

There are two defences. The first is in the model gateway: denied means a `denied` row in the call log, no network
request, and the fallback is tried with the same rules. The second is in the database: a trigger redoes the same sum when
each call is inserted, under the same lock as the overall cap. So two concurrent calls by the same agent cannot exceed
the cap together. Model comparison calls belong to no agent and do not count.

What happens when an agent reaches its cap? The task heartbeat does not call it and records the reason for the skip,
`AGENT_BUDGET_REACHED`. Scheduled reports do the same. Manual requests show the block before they start, in the
preflight, and the commercial chain preview adds up the maximum cost of the steps per agent and says which agent does not
fit. The other agents keep working. And the owner gets a Telegram alert at 80% and one at 100%, with a fixed text: the
agent's name and the percentage, never a model's text.

We finish with the spending page. In the "Cap per agent" section the owner sees, for each agent, the cap, how much it has
spent and reserved this month, what remains and a bar with the thresholds. To change a cap they write the value and the
reason; the confirmation says whether the cap goes up, down or stays the same, and warns if it exceeds the overall cap.
Below is the version history. On the Home page, under "To look at", a row appears when an agent is at 80% or stopped. It
is one more piece of autonomy: agents can work on their own, but each inside a budget the owner decides.
