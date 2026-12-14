# Episode 88 — Subtasks between agents

Expected length: about 10 minutes.

## Goal

By the end of the episode the CEO, while working on a task, can split it into subtasks for the other departments: the
CFO, the CMO, the CTO and R&D. The subtasks stay linked to the parent task. The CEO follows them in its updates, and the
owner sees the tree and the progress. Every subtask is born as a proposal: the owner opens it, or a delegation does,
within the limits the owner set.

## Optimised prompts

### Prompt 1 — The CEO splits the work

Origin: the owner's choice of 14/12/2026 ("Subtasks between agents", towards Paperclip-like autonomy); baseline sections
6 (autonomy grades), 8 (the CEO coordinates the departments) and 16, episodes 62 (tasks and CEO proposals), 80
(delegations), 85 and 87; rules 1, 6, 9, 11 and 12.

> Today the CEO proposes new tasks only from the planning report (`ceo.task_planning`) and all tasks are on the same
> level. Add subtasks.
>
> 1. **The link**: a task can have a parent in the same company, set at birth and never changed. One level only: a
>    subtask has no children. The parent's agent differs from the child's.
> 2. **Who proposes them**: the CEO, in the update of one of its open tasks, can propose at most two subtasks for the
>    CFO, CMO, CTO or R&D (agent, title, description, reason). The code creates them as `proposed`, origin `ceo`, with
>    the parent, under the CEO's daily proposal cap, in the transaction that completes the update and inside a
>    savepoint; or discards them with the reason, never queued. The owner can also create a subtask by hand.
> 3. **Who opens them**: the owner accepts or rejects, as for the other proposals. A valid `task.open` delegation, if it
>    covers the agent, opens them by itself with the usual rules (per-task cap, plafond, heartbeat); without a
>    delegation they stay proposed.
> 4. **Coordination**: the parent's update data (a new schema version) list the children with a reference ("S1"),
>    agent, status and the summary of their latest update with checks passed, redacted and as data; the child's data
>    carry the parent's title and description. No agent changes the status of another task.
> 5. **The owner**: on the task page a "Subtasks" section with each child's status, agent and spending, the total
>    spending of parent plus children (computed on read), "Create a subtask" and the link to the parent in the
>    children; closing a parent with open children asks for a confirmation that lists them, without closing them by
>    itself; in "Tasks" the filter by parent and children nested under the parent; a demo in `/anteprima-stile`.
> 6. **Tests**: pure rules, database constraints (one level, same company, different agents, fixed parent), the worker
>    with proposals, the cap and delegations, API, interface and the hostile-text battery (a child asking to change the
>    parent or permissions stays data).

## Outline

- **0:00 – 1:30** The problem: a CEO that coordinates, but tasks all on the same level.
- **1:30 – 3:00** The parent–child link: fixed, one level, different agents.
- **3:00 – 5:00** The CEO proposes subtasks: cap, discards with a reason, savepoint.
- **5:00 – 6:30** Who opens them: the owner or a delegation, never the agent.
- **6:30 – 8:00** Coordination: the parent sees its children, the child sees its parent, all as data.
- **8:00 – 10:00** The task page, closing with open children and the hostile texts.

## Full script

In the baseline the CEO is the one who coordinates the departments. But until today, in Iconweave OS, tasks were all on
the same level: the CEO could propose new ones only from the planning report, and there was no way to say "this CFO task
is part of the CEO's". Today subtasks arrive.

Let's start with the link. A task can have a parent. The parent is chosen when the task is born and never changes. There
is only one level: a subtask has no children. And the child goes to an agent different from the parent's, because the
point is to spread the work across departments. All these rules are also in the database, in a guard that reads the
parent while locking it, so two concurrent operations cannot get around them.

Next, who proposes. The CEO, while updating one of its tasks, can propose at most two subtasks, for the CFO, the CMO, the
CTO or R&D, with a title, a description and a reason. The code creates them as proposals, linked to the parent, in the
same transaction that completes the update, inside a savepoint. The CEO's daily proposal cap applies, with the same lock
as planning. If something is wrong, the proposal is discarded with a reason: an agent not allowed, a parent already
closed, a duplicate, the cap reached. Never queued.

Who opens them? The owner, by accepting or rejecting, as for the CEO's other proposals. Or a `task.open` delegation, if
the owner granted one covering that agent, with the usual rules: per-task cap, plafond, heartbeat. The database
functions that check delegations now also accept a CEO update, but only for a child of that update's task. No limit has
been widened.

Coordination goes through the data. When the CEO updates the parent task, it receives the list of children, S1, S2,
with the agent, the status and the summary of their latest update that passed the checks. When a child works, it
receives the parent's title and description. They are data, redacted as always: no agent can change the status of
another task, open it or close it.

On the task page the owner finds the "Subtasks" section: each child with agent, status and spending, and the total of
parent plus children, computed every time. There is "Create a subtask", to do it by hand. If they close a parent with
children still open, the confirmation lists them and says they stay open. And the hostile-text battery has a new
scenario: a child whose update tries to give the CEO orders stays data, and a CEO proposing a task for itself or for a
non-existent agent is discarded.
