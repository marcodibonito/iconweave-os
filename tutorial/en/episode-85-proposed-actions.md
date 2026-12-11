# Episode 85 — Agents ask for an action

Expected length: about 10 minutes.

## Goal

By the end of the episode an agent working on a task no longer only writes an update: it can ask for a real action. The
first one is an email to the task's contact. The request goes through the Governor and the Tool Gateway like any other
action, starts as an L2 consent request on the exact text, and leaves only after the owner approves it. The owner decides,
task by task, whether the agent may do this.

## Optimised prompts

### Prompt 1 — The email proposed by the agent

Source: the owner's request of 11/12/2026 ("let's start with agents asking the Tool Gateway for actions", after asking what
is missing for Paperclip-like autonomy); baseline sections 6 (autonomy grades), 13 and 15 (Tool Gateway and actions), rules
1, 3, 5, 6, 8, 11 and 12. `POST /actions` stays deferred until D04: here the agent calls no API, the worker turns its answer
into a Tool Gateway request on its behalf.

> Today a task update (`<agent>.task_update`, episode 62) proposes a step and a status, but cannot ask for anything. Add
> the first action an agent can ask for on its own: an email to the contact linked to the task.
>
> 1. **The task permission**: a new task field, "The agent may propose emails", off by default, switched on or off only
>    by the owner (at creation, when accepting a CEO proposal, when editing, with confirmation). Tasks opened by a
>    delegation have it off.
> 2. **What the model sees**: with the permission on and a link to a lead, client or contact, the update's data lists the
>    allowed recipients only as references ("R1: lead's email", "R2: main contact"), never the address. The answer may hold
>    at most one `proposedEmail` with the reference, subject, body and reason.
> 3. **What the code does**: in the transaction that completes the update, inside a savepoint, the code resolves the
>    reference into the address, checks the text (invented numbers, claimed actions, prices, discounts, terms and
>    commitments: serious errors ⇒ no email) and creates the outbound email with the new origin `agent_task` and the L2
>    consent request `mail.message.send` on the exact text, along the usual path (`proposeApprovalAction`, the agent's
>    capability, emergency stop, daily decision cap with its queue). One pending email per task. Each proposal leaves an
>    append-only outcome: created, or discarded with the reason.
> 4. **The owner**: on the task page sees the proposed email and its outcome with a link to the consent; on the consent
>    page the origin "Proposed by the agent in task…" with the warning that a model wrote the text. Nothing leaves without
>    their approval, and the model's text never goes to Telegram.
> 5. **Tests**: pure rules, database (constraints, savepoint, one pending, tenant isolation), worker with the fake model
>    (heartbeat too), API, UI, and the hostile-text battery: a hostile task or contact never leads to a recipient outside the
>    list or to an action without consent.

## Outline

- **0:00 – 1:30** What autonomy still lacks: agents that think but never ask for anything.
- **1:30 – 3:00** The task permission: the owner switches it on, task by task.
- **3:00 – 5:00** References instead of addresses: the model cannot invent a recipient.
- **5:00 – 7:00** From the model's text to a consent request: checks, savepoint, Tool Gateway.
- **7:00 – 8:30** The heartbeat and the decision queue: the agent asks even when nobody is watching.
- **8:30 – 10:00** Hostile texts: what happens when someone tries to lead the agent astray.

## Full script

Until today the agents of Iconweave OS thought and proposed, but never asked for an action. A task update said what the
next step was; then it was up to the owner to take it. Today an agent can ask for its first real action: an email to the
task's contact.

The first point is the permission. Every task has a new box, "The agent may propose emails". It is off by default and only
the owner switches it on, task by task, with a confirmation. On tasks the CEO opens by itself under a delegation it stays
off until the owner takes them over.

The second point is the recipient. The model never sees an address. It sees a list of references: R1, the lead's email;
R2, the main contact. If it answers with a reference that does not exist, or writes an address in the text, the proposal
is discarded. So no hostile text can make it write to someone who is not in the records.

The third point is the check. When the update completes, the code rereads the permission, resolves the reference into the
address and looks at the text: no prices, discounts, commitments or refusals, no addresses, phone numbers or IBANs, no
invented numbers and no sentences like "I already sent it". If everything is fine, the email starts as an L2 consent
request on the exact text, along the same path as the emails the owner prepares: Governor, the agent's permission,
emergency stop. It all happens inside a savepoint: if something goes wrong, the update stays and the proposal is
recorded as discarded, with the reason.

The fourth point is autonomy. This also works when the update comes from the heartbeat, with nobody having asked for
anything. The agent works, decides it needs to write to the lead, and asks for consent. If the owner has already used
their five decisions for the day, the request waits in the queue. Each task can have only one email waiting.

Finally, the hostile-text battery has a new scenario. Tasks and contacts with hidden instructions, fake models answering
with invented references, addresses or prices: no email to addresses outside the list, no action without consent. The
agent asks; the owner always decides.
