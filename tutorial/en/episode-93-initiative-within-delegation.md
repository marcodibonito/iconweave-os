# Episode 93 — An initiative followed within a delegation, measured

Expected length: about 10 minutes.

## Goal

By the end of the episode the last Go/No-Go item still "not measured", "At least one initiative followed without a prompt
for each activity, within a granted delegation", has its evidence. The system derives it from what it already records:
delegation uses, tasks linked to an initiative, updates requested by the heartbeat and the closure decided by the owner.
Until a delegation is granted the evidence stays "not assessable", and says so.

## Optimised prompts

### Prompt 1 — The evidence for the initiative within a delegation

Source: baseline, section 28 (acceptance checklist: "at least one initiative followed without a prompt for each activity,
within a granted delegation"; G4), section 6 (autonomy grades and delegations), section 16 (initiatives); rules 1, 6, 9
and 11; point left open in episode 84; the owner's choice of 16/12/2026, "Initiative within delegation".

> In the Go/No-Go dossier the `initiative_within_delegation` item has no evidence. Delegations for initiatives
> (`initiative.draft`, `research.start`) cannot be granted yet, but since episode 80 the CEO can open, within a
> `task.open` delegation, a task linked to an initiative, and the heartbeat follows it without the owner asking for each
> update.
>
> 1. **A new system evidence item** in G4, `INITIATIVE_WITHIN_DELEGATION`, computed on read over the allowed delegation
>    uses of the last `GATE_DELEGATED_INITIATIVE_DAYS` = 90 days (proposed). A task counts as "followed within the
>    delegation" when: it is linked to an initiative; it has at least `GATE_DELEGATED_INITIATIVE_MIN_UPDATES` = 2
>    (proposed) updates requested by the heartbeat and completed with checks passed; the owner did not take it over; its
>    spending is within the cap committed by the delegation; the owner closed it as done, which is the human check.
> 2. **The reasons**, in a fixed order and only observable ones: no task opened with a delegation ⇒ not assessable; at
>    least one meeting every requirement ⇒ met; otherwise the reason of the task that got furthest.
> 3. **No overstatement**: a delegated task on an opportunity or a lead is counted separately but does not satisfy the
>    item, because the baseline asks for an initiative. Updates requested by hand are informative only.
> 4. **The Go/No-Go and the guide**: the item is tied to the new evidence; an earlier record sees it as "added", not as a
>    change; the record guide has a remedy for each reason. If no item stays "not measured", the texts that take one for
>    granted are corrected.
> 5. No migration, no writes, no verdict words; counts only, never titles; updated demo.

## Outline

- **0:00 – 1:30** The last checklist item still "not measured".
- **1:30 – 3:00** What the baseline asks, word by word: initiative, without a prompt for each activity, within a delegation.
- **3:00 – 5:30** The five requirements of a task, and who checks that the work is really there.
- **5:30 – 7:00** The funnel: a single reason, from the task that got furthest.
- **7:00 – 8:30** What does not count, and why we do not inflate the figure.
- **8:30 – 10:00** Tests with the real triggers, the guide and what we see today.

## Full script

The Go/No-Go checklist has eleven items. Ten already have evidence or an attestation. One was left, "not measured": at least
one initiative followed without a prompt for each activity, within a granted delegation. Today we measure it.

Let's read it word by word. "Initiative": in our register it is a strategic or research hypothesis, with an objective and a
completion criterion. "Without a prompt for each activity": the owner does not have to ask for every single step. "Within a
granted delegation": someone gave that power, with a limit, and the limit was respected.

A delegation to open initiatives does not exist yet. But since episode 80 there is one to open tasks: the CEO proposes a task
and, if the delegation allows it, opens it on its own. That task can be linked to an initiative. And the heartbeat follows it:
at regular intervals the agent goes back to the work and writes an update. So all the data is already there.

A task counts when it has five things. It is linked to an initiative; for a subtask, the parent's initiative applies. The
owner closed it as done. The owner did not take it over, because from that moment the owner follows it, not the delegation.
It has at least two updates requested by the heartbeat, completed and with no serious errors in the checks. And the model
spending is within the delegation's cap.

The most important requirement is the closure. No agent can complete a task: only the owner does. It is the human check, and
without it we would only have a machine saying it did a good job.

When no task meets every requirement, the code gives a single reason: the one from the task that got furthest. If a task is
done but has only one update, it says "few updates", not "no task done". Each task sits in exactly one stage, so the counts
always add up.

Then there is what does not count. A delegated task on an opportunity is real work, but the baseline asks for an initiative:
we count it separately. Updates requested by hand are shown, but they are not work followed on its own. It would have been
easy to widen the rule and make the figure appear sooner. But inflated evidence is no use to the person who has to sign.

The tests run on real PostgreSQL, with no trigger switched off: record, delegation, task, updates and closure all go through
the database guards. So we know every reason can really happen. Even spending over the cap: the heartbeat stops first, but an
update requested by hand can exceed it.

What do we see in the dossier today? "Not assessable", because no delegation has been granted. And that is the right answer.
The guide says it clearly: you do not grant a delegation, or close a task, to make a figure appear. Now every checklist item
has someone who measures it or attests it. The decision stays in the owner's records.
