# Episode 76 — Every cost has an owner

Expected length: about 10 minutes.

## Goal

By the end of the episode every model call knows, from the moment it starts, which report or which comparison row it
belongs to, even if the worker dies halfway. The system measures calls without an owner with a new gate evidence,
"Costs attributed", which replaces the approximation used so far for the "Costs not attributable" stop condition of the
Go/No-Go dossier.

## Optimized prompts

### Prompt 1 — Link the call to its report when it starts, and count the ones without an owner

Origin: approximation declared in episode 74 (stop condition "Costs not attributable" tied to `COSTS_MEASURED`, "to be
confirmed"); baseline section 31 (initial stop conditions), section 26 (cost per task) and section 28 (G2 and G4, costs
measured); owner's choice of 9/12/2026, "Costs attributed".

> Today a `model_calls` row is tied to its report only at the end, through `agent_reports.model_call_ids` written by
> `finishAgentReport`. If the gateway throws (`runner.ts`: `modelCallIds: []`) or the worker dies (`WORKER_STOPPED`,
> `WORKER_LOST`, `LEASE_EXPIRED`), the call is left without a report, with its cost or reservation: a cost no page
> attributes. Comparisons already have `comparison_item_id`.
>
> 1. **Link at birth.** New migration: `model_calls.agent_report_id` with a composite foreign key
>    `(organization_id, agent_report_id)` to `agent_reports`, written by the `ModelGateway` in the same short transaction
>    as the `started` row (the caller passes the report; no extra call). Guard: immutable, never together with
>    `comparison_item_id`, report of the same organization with the same agent and task. Older rows are filled in the
>    migration only from the `model_call_ids` already saved (no guessing from times or tasks); the rest stay unlinked and
>    the page says so.
> 2. **Consistent closings.** When a report is closed (normal outcome, exception, `WORKER_STOPPED`, `WORKER_LOST`,
>    `LEASE_EXPIRED`, `QUEUE_EXPIRED`) `model_call_ids` is filled from the calls with that `agent_report_id`, in the same
>    transaction, so agent cost and outcome also count the calls of interrupted reports. Never a new call or a retry.
> 3. **System evidence `COSTS_ATTRIBUTED`** in G2 and G4, next to `COSTS_MEASURED`: non-`denied` calls of the last
>    `GATE_COST_ATTRIBUTION_DAYS` = 30 days (proposed) with neither a report nor a comparison row; zero calls ⇒ not
>    assessable, at least one without an owner ⇒ not met `UNATTRIBUTED_CALLS`, otherwise met; counts only (per report,
>    per comparison, without owner, of these with a cost or reservation). The stop condition "Costs not attributable" is
>    tied to `COSTS_ATTRIBUTED`; the "Costs measured and limited" item stays on `COSTS_MEASURED`. Signed records stay
>    readable; a new code is not a "changed" evidence.
> 4. **Interface.** In the call log (`/impostazioni/modelli/chiamate`) an "Attributed to" column (report with link,
>    comparison with link, "None" highlighted) and an `?attribuzione=report|comparison|none` filter with the common list
>    rule; the call page repeats it; the evidence links to the filtered list. Demo in `/anteprima-stile`, checked at 375 px.
> 5. **Tests**: guard and migration backfill on real PostgreSQL, call linked even when the fake provider throws or the
>    worker stops halfway, evidence with all four outcomes, no verdict words in the texts. No real model, no external
>    service.

## Outline

- **0:00 – 1:30** A Go/No-Go question: "are there costs we cannot attribute to anyone?".
- **1:30 – 3:30** Where the link got lost: at the end of the report, when the report gets there.
- **3:30 – 5:30** Linking at birth: one column, two triggers, the rule in the database.
- **5:30 – 7:00** The past without guessing: only the lists already saved.
- **7:00 – 8:30** The "Costs attributed" evidence in G2 and G4, and a stop condition that now really measures.
- **8:30 – 10:00** The call log with "Attributed to", and the tests: a throwing provider, a worker stopped halfway.

## Full script

In episode 74 we built the Go/No-Go dossier. Among the baseline's stop conditions there is one that just says: "Costs
not attributable". Back then we tied it to the "Costs measured" evidence, meaning: there is a spending cap and at least
one call has a cost. And we wrote it plainly: it is an approximation, to be confirmed. Measuring a cost does not mean
knowing who it belongs to. Today we settle that account.

Let's start with how it worked. When an agent writes a report, the worker calls the model through the model gateway. The
gateway writes a row in the call log, with the reservation on the spending cap, and then, once the call is over, the
charged cost. But the link between the call and the report was born only at the end: when the report closed, it saved
the list of its calls. And what if the report never got there? If the gateway threw an unexpected error, the runner
closed the report with an empty list. If the worker was stopped, or vanished, the report was closed as interrupted, with
no list. In all those cases the call stayed there, with its cost or its reservation, belonging to no one. A real cost
that no page showed. That is exactly what the stop condition wants to find.

The fix moves the link to the start. The call row now has a column, the report it belongs to, written by the model
gateway in the same short transaction in which the row is born, together with the reservation. The report runner always
passes its report; whoever calls the gateway must say so explicitly, and a call outside reports honestly becomes
"without an owner". The database enforces the rule with a guard: the report must belong to the same company, be running,
have the same agent and the same task, and the link never changes. A call cannot belong both to a report and to a
comparison row, which already have their own link.

Then there is closing. A second trigger, every time a report moves from queued or running to completed, failed or
denied, adds to its list the linked calls that are missing. It does not matter which path closes the report: the normal
outcome, the runner's exception, the worker's orderly stop, the lost worker, the expired lease. The trigger only reads:
no new call and no retry. So the agent cost and outcome pages, which read that list, also count interrupted reports.

And the calls already made? The migration links them, but without guessing. It only uses the lists the reports had
already saved, with the same agent and the same task. If a call appears in two reports, it links it to neither. We infer
nothing from nearby times or similar tasks: a guessed link would be worse than no link. Calls of reports interrupted
before today stay without an owner, and we say so.

Now we can measure. In gates G2 and G4, next to "Costs measured", a new system evidence is born: "Costs attributed". It
looks at the calls of the last thirty days, a proposed value not yet approved, excluding those denied before starting.
If there are none, it is not assessable. If even one has neither a report nor a comparison, it is not met, with the count
and how many of those carry a cost or a reservation. The thirty days also take care of the past: old calls without an
owner leave the window on their own, without rewriting data. The dossier's "Costs not attributable" stop condition now
uses this evidence, no longer the approximation. And records already signed? They stay readable: a new code the record
had not seen is shown as "evidence added after the record", not as a change.

Finally the interface. The call log has an "Attributed to" column: the report with its link, the comparison with its
link, or "None", highlighted. A filter shows only calls without an owner, and that is where the gate evidence points. On
a phone the table turns into cards. The tests check it on real PostgreSQL: the fake provider that throws, the gateway that
throws after writing the row, the worker stopped halfway through a call. In every case the call has its report. Every
cost now has an owner.
