# Episode 91 — Closure proposed by the agent

Expected length: about 10 minutes.

## Goal

By the end of the episode, when an agent considers a task finished, it says so with an orderly proposal: what it
completed, which facts support it and what is still open. The owner reads it and decides with one click: close the task,
or answer what is missing, and the agent picks up from there. The agent never closes anything by itself.

## Optimised prompts

### Prompt 1 — Propose the end, do not decide it

Origin: the owner's choice of 15/12/2026 ("Closure proposed by the agent", towards Paperclip-like autonomy); baseline
sections 6 (autonomy grades) and 16; episodes 62 (tasks and heartbeat), 87 (conversation), 88 (subtasks) and 89 (team);
rules 1, 9, 10 and 11 ("no agent approves its own work as the only check").

> Today an agent can only suggest the "to close" status at the bottom of an update, and the owner has to find out alone
> what was done. Turn that suggestion into a closure proposal.
>
> 1. **The proposal**: in the `<agent>.task_update` answer a `closure` field, required when the suggested status is
>    `da_chiudere` and null otherwise: the results (one to five, each with references to the data supporting it) and what
>    is still open (possibly empty). Unknown reference ⇒ serious error; subtasks still open or unanswered messages ⇒
>    warning. With serious errors the proposal does not exist.
> 2. **Its state**, computed on read by a single pure rule: pending, accepted, declined, superseded. Only the proposal of
>    the latest completed update is pending, on a task that is still active and has not changed since.
> 3. **The owner's decision**: "Close the task" moves it to done and records which proposal was accepted; "Not yet" asks
>    what is missing and writes it as a message in the conversation, waiting for an answer. Both with the expected
>    version; a superseded proposal ⇒ 409 and a reloaded page. Closing a parent with open children asks for the usual
>    confirmation.
> 4. **The heartbeat**: with a pending proposal the task does not update itself (skip with the reason), so nothing is
>    spent until the owner decides.
> 5. **Where it shows**: at the top of the task page, in "Tasks" (mark and filter), in the Home's "To look at" and among
>    the signals of the "Team" page. Model text always as plain text with the warning, never on Telegram. A demo in
>    `/anteprima-stile`.
> 6. **Tests**: state rule, database constraints, worker and heartbeat, API with racing decisions, interface and the
>    hostile-text battery (a text saying "close the task" stays data).

## Outline

- **0:00 – 1:30** The problem: the agent says "to close", but what did it do?
- **1:30 – 3:00** The proposal: results with references, and what is still open.
- **3:00 – 4:30** Four states and a single rule, computed on read.
- **4:30 – 6:00** The decision: "Close the task" or "Not yet".
- **6:00 – 7:00** The heartbeat waits: no spending until someone decides.
- **7:00 – 8:30** The defences: the database, racing decisions, hostile texts.
- **8:30 – 10:00** The pages and the choices to confirm.

## Full script

An agent works on a task, writes its updates, and at some point says: "to close". Until today that was one word at the
bottom of a text. To know whether it was true you had to read everything again. Meanwhile the heartbeat kept waking the
agent up, and every wake-up costs money. Today that word becomes a proposal.

The proposal has two parts. The first is what appears to be done: one to five results, and each must say what supports it.
An owner's message, a subtask, an earlier update. The code checks the references: if the agent cites one that does not
exist, the proposal is void. The second part is what is still open. It can be empty, but the agent has to say so.

A proposal can be pending, accepted, declined, or no longer valid. We do not store this state: we compute it every time,
with a single rule. A proposal is pending only if it comes from the latest update, if the task has not changed and if the
owner has not written anything in the meantime. Otherwise it talks about a situation that no longer exists. The same rule
serves the task page, the list, the Home, the heartbeat and the "Team" page, so they all say the same thing.

Then the decision. "Close the task" moves it to done, and the history records which proposal was accepted. "Not yet" asks
one thing only: what is missing? The answer becomes a message in the conversation, and the agent picks up from there. If
some subtasks are still open, the confirmation lists them: closing the parent does not close the children.

Until the owner decides, the heartbeat skips that task. It is common sense: if the agent is done, there is no point paying
it to repeat so.

The defences. The database accepts a closure from a proposal only if the owner decides it, and only if the proposal really
exists, belongs to that task and passed the checks. If two decisions arrive together, one counts. And the hostile-text
battery has a new scenario: a message orders the agent to close the task, and a fake model obeys in four different ways.
The task does not move.

Some choices remain to confirm. A blocked task cannot be closed directly: the proposal can only be declined, or the task is
unblocked first. And on its first update, when it has nothing to cite yet, the agent cannot propose the closure. No agent
approves its own work: today it can say "I am done", but the word "done" still belongs to the owner.
