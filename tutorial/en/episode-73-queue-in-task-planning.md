# Episode 73 — The consent queue in the CEO's task planning

Expected length: about 10 minutes.

## Goal

By the end of the episode, when the CEO proposes tasks to the agents it also knows how many consent requests are
waiting in the queue for the daily cap, and on which day the last one will be presented. It treats them as a capacity
limit for the next few days, not as backlog: it does not propose tasks that soon need more consents when the queue
already runs past today, and it never proposes tasks to "clear" the queue. Planning reports already saved stay readable
in their original shape.

## Optimized prompts

### Prompt 1 — Queued requests in the task planning data

Source: open point written in CLAUDE.md in episode 68 ("the CEO's task planning (`readTaskPlanningFacts`) keeps the old
`approvals` block and does not receive the queue"); episodes 48 (daily decision cap, rule 6, D11) and 62 (tasks and CEO
proposals); the owner's choice of 3/12/2026, "Queue in task planning".

> Today `readTaskPlanningFacts` (`packages/database/src/task-planning.ts`) copies only three consent fields from the
> briefing (`pending` of presented requests, `oldestPendingHours`, `approvedExpiringWithin24h`) and the
> `taskPlanningCompanySchema` schema (`packages/contracts/src/task-planning.ts`) uses `briefingApprovalsV1Schema`.
> Requests queued for the cap never reach the CEO.
>
> 1. **Data.** The planning facts move to `schemaVersion` 2 and the `company.approvals` block takes the briefing v2
>    shape (`briefingApprovalsSchema`: `pending` and `oldestPendingHours` of presented requests only, `queued`,
>    `oldestQueuedHours`, `lastQueuedExpectedDay`, `approvedExpiringWithin24h`), read in the same transaction with the
>    same rule (`readApprovalQueueFacts`, already used by briefing, evening and CTO): one number, one rule. No migration,
>    no names, no new text sent to the model.
> 2. **Saved reports.** `taskPlanningFactsV1Schema` and `taskPlanningStoredFactsSchema` (a union discriminated on
>    `schemaVersion`), as for the three tasks of episode 68: v1 reports are read back and the report page says so ("At
>    the time queued requests were not distinguished", the `queueNoteFor` sentence). Every reader of saved data (UI,
>    tests, checks) uses the stored schema, never the new one.
> 3. **Fixed instructions** of the `ceo.task_planning` task (`apps/worker/src/agent-reports/task-planning.ts`): only
>    presented requests are "to decide"; queued ones are capacity already committed for the next days, not backlog nor
>    work to propose; with `lastQueuedExpectedDay` past today, do not propose tasks whose next step immediately leads to
>    new consent requests, and say so in the assumptions; never propose to bypass, advance or clear the queue (early
>    presentation belongs to the owner alone). `INVENTED_NUMBER` accepts the new values and the date.
> 4. **Interface.** Where the planning's sent data appear (`/rapporti/{id}`, demo in `/anteprima-stile`), the new rows
>    in words as for the briefing; v1 with the note.
> 5. **Tests**: v2 data with presented, queued and decided requests on real PostgreSQL (same numbers as the briefing of
>    the same company at the same instant, another company never counted, expected day with the policy cap and with
>    the proposed one); reading a v1 report back; instructions; number check; report page for v1 and v2. The cap and
>    the CEO's proposal rules do not change.

## Outline

- **0:00 – 1:00** The open point of episode 68: the planning CEO does not see the queue.
- **1:00 – 2:30** Why it matters: the daily decision cap is a capacity, and the queue commits it.
- **2:30 – 4:30** The data: the same block as the briefing, read in the same transaction, one number and one rule.
- **4:30 – 6:00** Reports already saved: two data versions and an honest note, different from the briefing's.
- **6:00 – 8:00** The fixed instructions: capacity, not backlog; no tasks that immediately need more consents.
- **8:00 – 10:00** The tests and what does not change: proposal cap, rules, no migration.

## Full script

In episode 68 we taught the briefing, the evening report and the CTO report to tell two things apart: the consent
requests the owner has to decide today, and those waiting in the queue because the daily decision cap is already full.
And we left an open point: the CEO, when proposing tasks to the agents, still received the old shape, three numbers,
without the queue. Today we close it.

Why does it matter? The daily cap says how many ordinary decisions a day can reach the owner. If the queue already runs
to the day after tomorrow, every task that leads straight to an email to approve or a write to an external service makes
that queue longer. The CEO decides nothing, it is at level A, but it proposes: and a proposal that ignores the owner's
capacity is a worse proposal.

Data first. We did not write a new read. Planning takes the briefing's numbers, read in the same transaction, and now it
also takes the whole consent block as it is: presented requests to decide, the oldest one, how many are queued, the
oldest in the queue and the day the last one will be presented. It is the same object as the briefing, computed with the
same function, so the numbers match by construction. A test checks it anyway, on real PostgreSQL, with presented, queued
and decided requests, another company that must never move anything, and the expected day computed with the policy cap
and with the proposed one.

Then the reports already saved. The data sent to the model is a snapshot, and a snapshot is never rewritten. So the data
shape moves to version 2, and version 1 stays readable with its own schema. There was a subtlety here: for the briefing,
the note on old reports says that "awaiting your decision" also counted the queue. For planning that is only true until
December 2, because since episode 68 that number already counted only presented requests. The agent noticed and wrote
its own note that says exactly this. Better one more sentence than a wrong one.

The CEO's fixed instructions now say three things. Only presented requests are to be decided. Queued ones are capacity
already committed for the next few days: not backlog, not today's problem, not work to propose. And if the queue runs
past today, the CEO does not propose tasks whose next step leads straight to new consent requests, and writes this in the
notes as an assumption. Plus a ban: never propose to bypass, advance or clear the queue. Presenting a request early is
the owner's decision alone.

The invented-number check did not change: it takes the allowed numbers from all the data sent, so the queue counts and
the date pass on their own. A test confirms it, and confirms that a number missing from the data is still a serious
error.

What does not change: the CEO's proposal cap, the rules by which the code creates or discards proposals, the database.
No migration. Tests rise to four thousand four hundred and sixty-two without a database, and those on PostgreSQL all
pass. The CEO sees the owner's calendar a little better, and still only proposes.
