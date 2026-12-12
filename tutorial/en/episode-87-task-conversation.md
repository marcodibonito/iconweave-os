# Episode 87 — The conversation inside a task

Expected length: about 10 minutes.

## Goal

By the end of the episode the owner can reply to an agent's update, or ask it a question, inside the task. On the next
round the agent reads the message as data, answers point by point and carries on with the work. The task becomes a
conversation: the owner steers the agent without rewriting the task and without switching off the heartbeat.

## Optimised prompts

### Prompt 1 — Questions and answers inside the task

Origin: the owner's choice of 12/12/2026 ("Conversation inside the task", towards Paperclip-like autonomy); baseline
sections 6 and 16, episode 62 (tasks and heartbeat), rules 1, 9 and 11.

> Today the owner writes free notes on a task (`agent_task_notes`) and the agent's update (`<agent>.task_update`)
> receives them as data and can ask questions (`questions`), but there is no link between a question and its answer.
> Turn the task into a conversation.
>
> 1. **The owner's message**: a note can reply to a specific update of the same task and can ask for an answer ("I
>    expect an answer"). Append-only, as today.
> 2. **What the agent sees**: the update's data (a new schema version; the previous one can still be read) list the
>    owner's messages with a reference ("M1"), the update they reply to ("U1") and whether they expect an answer, with
>    texts redacted as today. The model's answer may contain `replies`: for each message the reference and the answer.
>    Checks: an unknown reference, invented numbers or claimed actions in the replies are serious errors; a message that
>    expects an answer and does not get one is a warning.
> 3. **What the code does**: in the transaction that completes the update, with the checks passed, it records
>    append-only which update answered which message. A message is "waiting", "answered" or "not answered" (the task was
>    closed first): computed on read, never stored.
> 4. **The heartbeat**: a message that expects an answer starts the update at the next round even if the interval has
>    not passed, always within emergency stop, spending caps (overall, agent, task) and delegations. No other effect:
>    answering does not change the task's status, creates no actions and never goes to Telegram.
> 5. **Interface**: on the task page a single timeline with messages and updates; "Reply" under each update (with its
>    questions in view), an "I expect an answer" checkbox, the agent's answer under the message as plain text with the
>    warning that a model wrote it; messages waiting for an answer in "Tasks" and on the Home page; a demo in
>    `/anteprima-stile`.
> 6. **Tests**: pure rules, database constraints and isolation between companies, the worker with heartbeat and checks,
>    API, interface, the hostile-text battery (an owner message containing instructions stays data for the agent, and a
>    model answer pretending to be the owner stays text).

## Outline

- **0:00 – 1:30** The problem: the agent's questions and the owner's notes never meet.
- **1:30 – 3:00** The owner's message: a reply to an update and "I expect an answer".
- **3:00 – 5:00** What the agent sees: messages M1, updates U1, and checked replies.
- **5:00 – 6:30** The record: who answered whom, only with the checks passed.
- **6:30 – 8:00** The heartbeat brought forward, within emergency stop, caps and delegations.
- **8:00 – 10:00** The timeline on the task page and the hostile texts.

## Full script

For a few episodes now the agents of Iconweave OS have been working on their tasks by themselves: the heartbeat calls
them at regular intervals and each time they write an update. In those updates they also ask the owner questions. And
the owner could write notes on the task. But the two never met: a note did not know which question it answered, and
nobody knew whether the agent had answered a note. Today the task becomes a conversation.

The first piece is the owner's message. Under each update there is "Reply": it opens the note form with that update's
questions in view, so you answer knowing what you are answering. And there is a new checkbox, "I expect an answer". The
note stays append-only, as before: it cannot be changed or deleted.

Then, what the agent sees. The update's data move to a new version. The owner's messages arrive with a reference, M1,
M2, together with the update they reply to, U1, and whether they expect an answer. At most ten messages arrive, those
waiting first, and only those written before the request, so the agent never answers something it has not seen. In its
answer the model can write `replies`: for each message the reference and the answer. The code checks: a reference that
does not exist is a serious error, like invented numbers or actions claimed as done; a message that expected an answer
and did not get one is a warning.

The record is written in the same transaction that completes the update, inside a savepoint: if something goes wrong the
report still completes. It records, append-only, which update answered which message, and only if the checks passed. The
text of the answer stays in the report. The message's state, waiting, answered or closed without an answer, is computed
every time it is read.

The heartbeat changes in one place only. A message that expects an answer makes the task due at the next round, even if
the interval has not passed yet. Everything else stays as it was: the emergency stop, the overall cap, the agent's cap and
the task's cap, the assigned model, delegations. And answering does not change the task's status, creates no actions and
sends nothing to Telegram.

On the task page there is now a single timeline, with messages and updates in order of time. Under each message the
agent's answer appears as plain text, with the warning that a model wrote it and a link to the report. In "Tasks" a mark
shows messages waiting, and on the Home page a row appears if a message has been waiting for more than a day. Finally,
the hostile-text battery has a new scenario: a message containing instructions stays data, and a model answer pretending
to be the owner stays text. No action, no permission changed.
