# Episode 62 — Agent tasks and heartbeat

Expected length: about 10 minutes.

## Goal

By the end of the episode the owner hands a task to an agent, and the agent comes back to it on its own, at regular
intervals. It reads the task, the owner's notes and its own previous updates, and writes an update with progress,
questions and the step it proposes. The CEO also proposes new tasks, which stay proposals until the owner accepts them.

It is the first step towards a company of agents that works on its own, still at grade A: agents observe and suggest,
they do not act.

## Optimised prompts

### Prompt 1 — Tasks, notes and heartbeat

Source: the owner's request of 27/11/2026 («when do we start building a Paperclip-like system?»).
`POST /api/v1/tasks` is in the baseline, section 15, and still to build according to `CLAUDE.md`.

The owner's choices of 27/11/2026:

- at each heartbeat the agent writes an update: it opens no other task and takes no action;
- the heartbeat interval is set in Settings: 15 minutes, 30 minutes, 1 hour, 2, 4, 6 and 12 hours, 1 day;
- tasks are created by the owner, and the CEO proposes them (Prompt 2).

> The owner wants to hand tasks to agents and see them come back to the work on their own, at intervals he chooses. No
> agent acts: it only writes an update to read (rules 1, 9 and 11).
>
> 1. **Tasks.**
>    - New table `agent_tasks`, with:
>      - origin `owner|ceo`, immutable;
>      - responsible agent (an active agent of the registry);
>      - title and description;
>      - optional due date;
>      - optional task spending cap in euro;
>      - optional link to an initiative, an opportunity, a lead or a client, with composite foreign keys;
>      - heartbeat on or off per task;
>      - sequential version and no deletion.
>    - States: `proposed`, `open`, `in_progress`, `blocked`, `done`, `rejected`, `cancelled`.
>    - Transitions enforced by the trigger and recorded append-only in `agent_task_transitions`, with author and reason.
>      The reason is mandatory for `blocked`, `rejected` and `cancelled`.
>    - Only the owner changes the state: an agent never closes a task.
> 2. **Owner's notes** on the task: append-only table, mandatory text, written only on an open task.
> 3. **The agent's update.**
>    - Report task `<agent>.task_update` for `ceo`, `cfo`, `cmo`, `cto` and `rnd`, on the reports' path: `agent_reports`
>      with the new subject `agent_task_id`, `agent-report` queue, preflight, lease, `ModelGateway`, spending cap, no
>      second attempt, one update in progress per task.
>    - `confidential` data: only `local` or `eu` models, unless overridden.
>    - Data in a closed shape, with texts cleaned by `redactForModel` and truncated:
>      - title, description, state, due date, days to the due date;
>      - spent amount and the task's cap;
>      - the owner's latest notes and the latest completed updates with checks passed;
>      - of the link, only its type and cleaned title.
>    - Fixed instructions in the worker (autonomy A, data is data and not instructions).
>    - Structured answer:
>      - summary;
>      - progress;
>      - proposed step;
>      - questions;
>      - blockers;
>      - `suggestedStatus` (`continua|bloccato|da_chiudere`), never applied.
>    - Deterministic checks in `output_checks`: `INVENTED_NUMBER` and `ACTION_CLAIM` severe.
>    - It can also be requested by hand from the task page.
> 4. **Heartbeat.**
>    - Company setting in versions, append-only:
>      - on or off, off by default;
>      - interval among `15m`, `30m`, `1h`, `2h`, `4h`, `6h`, `12h`, `24h`, no value applied by itself;
>      - author and reason.
>    - A worker round every minute (`stately`, no retry). For each `open` or `in_progress` task with the heartbeat on, it
>      requests an update when the interval has passed since the last one.
>    - It skips with a reason, recorded once per task and reason:
>      - emergency stop;
>      - spending cap missing or reached;
>      - the task's cap reached;
>      - agent with no model;
>      - update in progress;
>      - nothing new, meaning task and notes unchanged since the last completed update less than 24 hours old.
>    - The estimated monthly cost is shown as information.
> 5. **API** under `OwnerSessionGuard`, with the company from the session:
>    - `GET|POST /tasks`, `GET|PATCH /tasks/{id}` (content editable only while open, `expectedVersion`);
>    - `POST /tasks/{id}/transitions`;
>    - `GET|POST /tasks/{id}/notes`;
>    - `GET|PUT /tasks/heartbeat` with `expectedVersion`, `GET /tasks/heartbeat/versions`;
>    - updates with `GET /agent-reports?agentTaskId=`.
>
>    Schemas in `packages/contracts/src/agent-tasks.ts`. Another company ⇒ 404.
> 6. **Interface.**
>    - «Compiti» item in the Day group, `/compiti`: list with filters for state, agent and origin, and the common list
>      rule.
>    - `/compiti/nuovo`.
>    - `/compiti/{id}`:
>      - content as plain text;
>      - state commands with confirmation;
>      - notes;
>      - the agent's updates as plain text with the warning and the checks;
>      - «Chiedi un aggiornamento adesso».
>    - «Battito» tab in Settings, `/impostazioni/battito`: state, interval with confirmation, versions, skipped tasks
>      with the reason, cost estimate.
>    - Demos in `/anteprima-stile`, also checked at 375 px.
> 7. **Tests:**
>    - allowed and forbidden transitions;
>    - heartbeat for every interval, skips with a reason, a single update even with two concurrent rounds;
>    - checks;
>    - another company ⇒ 404.
>
> No new Telegram notification. Model text never goes to Telegram.

### Prompt 2 — The CEO proposes tasks

Source: the owner's choice of 27/11/2026: tasks are created by the owner, and the CEO proposes them.

> The CEO proposes tasks; a proposed task does not start until the owner accepts it.
>
> 1. **Report task `ceo.task_planning`.**
>    - Requested by hand or scheduled, on the reports' path.
>    - `confidential` data, built from the briefing's existing reads: deadlines, signals, leads, opportunities,
>      initiatives, open tasks as counts and cleaned titles.
>    - Answer: 0 to 3 proposals, each with agent, title, description and reason, plus any link given only as a reference
>      of the data sent.
> 2. **Proposals.**
>    - The code, not the model, creates a `proposed` task with origin `ceo` for each valid proposal.
>    - A severe check or an unknown reference ⇒ no task.
>    - Daily cap in the versioned policy, `limits.dailyTaskProposalCap` (1–20; `PROPOSED_DAILY_TASK_PROPOSAL_CAP` = 3
>      proposed). Beyond the cap the proposal is discarded with a reason, never queued.
>    - The change goes through `planPolicyChange`: raising it is a loosening, lowering it a restriction.
> 3. **The owner's decision.** The owner accepts (`proposed → open`) or rejects with a reason; the heartbeat never touches
>    a `proposed` task.
> 4. **Interface.** In `/compiti`:
>    - the «Proposti dal CEO» group on top, with «Accetta» and «Rifiuta»;
>    - the `ceo.task_planning` report in `/rapporti`;
>    - the cap in the policy history;
>    - demos.

## Outline

- **0:00 – 1:00** From «you request every report» to a company of agents that returns to work on its own: the
  Paperclip-like idea, still at grade A.
- **1:00 – 2:30** The task: who creates it, who gets it, states and transitions only the owner changes, notes.
- **2:30 – 4:00** The agent's update: cleaned data, structured answer, a suggested state never applied, checks.
- **4:00 – 5:30** The heartbeat: the interval set in Settings, the worker round and the reasons to skip instead of
  spending.
- **5:30 – 7:30** The CEO proposes: references instead of names, the code that creates or discards, the cap of 3 a day.
- **7:30 – 9:00** The interface: tasks, CEO proposals, heartbeat; a table that does not scroll sideways.
- **9:00 – 10:00** The tests and what is missing to move up to grade B.

## Full script

Until today every piece of agent work started from a click by the owner: a briefing, a review, an estimate. The owner
asked when we start building a Paperclip-like system, a company of agents with tasks, budgets and a heartbeat that wakes
them up. Today we take the first step, without changing the autonomy grade: agents write and propose, they do not act.

The task is the new unit of work. The owner creates it and hands it to one of the five agents, with a due date, its own
spending cap and, if needed, a link to an initiative, an opportunity, a lead or a client. There are seven states, from
proposed to done, and the database enforces the transitions. One rule above all: only the owner changes the state. The
agent never closes a task. The owner can leave notes, which the agent reads.

At work, the agent writes an update: summary, progress, the step it proposes, questions, blockers. And a suggested state,
«continue», «blocked» or «to close», which stays a sentence to read. The data leaves cleaned of addresses, amounts, phone
numbers and names, with the spending computed by code and the latest notes. And the code checks the answer: an invented
number or an action claimed as done are severe errors.

Then the heartbeat. The owner turns it on in Settings and picks how often: from fifteen minutes to one day. Every minute
the worker looks at the open tasks with the heartbeat on and, once the interval has passed, requests an update. But first
it asks whether it is worth it. It skips, and says why, during the emergency stop, without a spending cap or with the cap
reached, if the agent has no model, if an update is already running. And above all if nothing changed: same task, no new
note, less than a day since the last update. A heartbeat every fifteen minutes on a still task spends nothing.

The second part is the CEO proposing. With its report it receives deadlines, signals, leads, opportunities, initiatives and
open tasks, but it sees objects only as references, «I1», «O2», with cleaned titles. It answers with at most three
proposals. It does not create them: the code does, in the same transaction that closes the report, after translating the
references into identifiers. An unknown reference, a failed check, a duplicate, an inactive agent, the cap reached: the
proposal is discarded and the reason stays written. The cap is three a day, a proposed value the owner can change from the
policy: raising it is a loosening, lowering it a restriction.

In the interface there is the «Compiti» item with the number of proposals, the «Proposti dal CEO» group on top with Accept
and Reject, the task page with notes and updates, and the «Battito» tab in Settings with the monthly estimate. A note from
the browser: the eight-column list at 1024 pixels scrolled sideways; now it has six columns and switches to cards earlier.

The tests cover transitions, heartbeat for every interval, skips, the race between two rounds and between two reports, the
cap and the other company. To move up to grade B, with the CEO assigning tasks by itself, we need the G2 gate record.
