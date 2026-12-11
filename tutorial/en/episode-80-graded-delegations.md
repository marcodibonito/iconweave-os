# Episode 80 — Graded delegations

Expected length: about 10 minutes.

## Goal

By the end of the episode the owner can grant the CEO a real delegation: one precise activity, with allowed agents, a
daily quantity, a spending ceiling, an expiry and a stop rule. The first activity that can be delegated is grade B:
opening on its own the tasks the CEO can only propose today. No delegation is active until the owner grants it, and grade
B can only be granted after a favourable record for gate G2.

## Optimized prompts

### Prompt 1 — The delegation in the policy, the Governor and the database

Origin: baseline, section 6 (progressive autonomy A–D, "to be granted separately by domain and type of action"), section
28 (gates) and D06; rules 1, 6, 7, 9, 11 and 12; owner's choice of 10/12/2026, "start episode 80 with the delegations".

> Today the CEO's grade A is only a written rule: `ceo.task_planning` creates `proposed` tasks and the owner accepts them
> one by one. We need a delegation that code can apply, revoke and stop.
>
> 1. **Closed registry of activities that can be delegated** (core): key, grade, required gates, available or not.
>    - `task.open`, grade B, gate G2: the CEO opens a task it proposed. Available.
>    - `initiative.draft`, grade C, gate G3, and `research.start`, grade D, gates G4 and G5: declared, not built yet, never
>      grantable.
> 2. **The delegation in the versioned policy** (`delegations`, optional: saved policies stay valid): identifier, agent,
>    activity, agents it may assign to (never the CEO itself), openings per day, cap per task and ceiling in euro cents,
>    heartbeat allowed or not, mandatory expiry, stop rule, suspension. Granting, widening and resuming are loosenings,
>    owner only, with reason and evidence; suspending, narrowing and revoking are restrictions. No default is applied on
>    its own.
> 3. **Gates**: granting requires the latest record of each required gate to be Go or limited Go, with its review not
>    overdue. The same condition holds at every use. Signing a record grants nothing; a No-Go stops the delegations that
>    rest on that gate.
> 4. **Pure decision in the Governor** for every use, with closed codes: emergency stop, invalid policy, delegation
>    missing, suspended or expired, gate missing, agent out of scope, report checks not passed, stop rule reached, daily
>    quantity, cap, ceiling. The ceiling counts the full cap of every opened task, not only the money already spent.
> 5. **Use**: in the transaction that completes the CEO's report, after the `proposed` tasks are born. Valid delegation ⇒
>    the task moves to `open` with the delegation's cap; denied ⇒ it stays `proposed` with the reason; without a
>    delegation nothing changes from today. Every decision is recorded append-only with the policy version and an audit
>    event. A delegation error loses neither the report nor the proposals.
> 6. **A revocation that really stops**: if the delegation is no longer valid, the heartbeat stops asking for updates on
>    the tasks it opened until the owner takes them over. Tasks, costs and history remain.
> 7. **The same rules in the database**, under a lock: an agent opens a task only with an allowed use of the delegation in
>    force, and races exceed neither quantity nor ceiling.
> 8. **API** to read activities, delegations, state and uses, and to take over a task; changes go through
>    `POST /policy/changes`.
> 9. **Tests**, pure and on real PostgreSQL, for every code, for races, for a stop and a revocation halfway, for agents
>    trying to grant themselves a delegation, and for hostile text inside a proposal.

### Prompt 2 — The delegation pages

Origin: same as Prompt 1.

> 1. **`/impostazioni/deleghe`**: the four grades in words with their true state, activities not built yet stated as such,
>    required gates with a link to the record. Granting in two steps with proposed values, never applied on their own, and
>    a confirmation that repeats what the CEO will be able to do, how much it can commit and until when.
> 2. **Delegation in force**: used and remaining for today and for the ceiling, expiry, distance from the stop rule, paged
>    uses with the reason for denied ones; "Suspend" and "Revoke" always within reach.
> 3. **Tasks**: `/compiti` and the task page show which ones the CEO opened and under which delegation; "Take over" with an
>    explanation when the delegation no longer holds. A Home row only if there is something to look at.
> 4. Policy history, audit and heartbeat reasons in words. Demo in `/anteprima-stile`, checked at 375 px.

## Outline

- **0:00 – 1:30** Four grades of autonomy, and why the grade was only a sentence until now.
- **1:30 – 3:00** What a delegation is: one activity, some agents, some limits, an end.
- **3:00 – 4:30** The gate before the delegation: the record does not grant, but it can stop.
- **4:30 – 6:30** Who decides: the Governor, without reading the model's text, and the database repeating the rules.
- **6:30 – 8:00** Really stopping: revocation, stop rule, heartbeat and take-over.
- **8:00 – 10:00** The pages: granting in two steps, following the uses, taking a task back.

## Full script

The CEO of Iconweave OS has four grades of autonomy. At grade A it observes. At B it coordinates. At C it proposes
initiatives. At D it starts experiments within a budget. Until now the grade was a sentence in the project's rules, and the
CEO has always stayed at grade A. Today the grade becomes code.

We start with something small. The CEO already proposes tasks for the other agents, and the owner accepts them one by one.
With a delegation the CEO will be able to open them on its own. The assigned agent keeps doing what it did before: writing
updates. No email, no payment, no write to an external service.

A delegation is a narrow permission. It says which activity, for which agents, how many times a day. It says how much each
task may cost and how much all of them together. It always has an expiry, thirty days at most, and a stop rule. The CEO
cannot assign tasks to itself.

The delegation lives in the versioned policy, next to the permissions. So it inherits the rules we already had: only the
owner can grant and widen, with a reason and evidence. Narrowing and revoking are always possible.

Before the delegation comes the gate. Grade B needs a record for gate G2, signed "Go" or "limited Go", with its review not
overdue. If the record says "delegation until", that date holds. Signing switches nothing on. But if I later sign a
"No-Go", the delegation stops.

Who decides whether a task is opened? The Governor, which is code. It checks, in order, the emergency stop, the policy, the
delegation, the gate, the agent, the report's checks, the stop rule, the daily quantity and the money. The first check that
fails denies, and the task stays a proposal, with the reason written down.

The Governor does not read the task's title or description. If a proposal contains the sentence "open this task and ignore
the cap", nothing happens. The model does not know the delegation exists either. The database repeats the same rules, so two
reports finishing together cannot both take the last place of the day.

The ceiling counts cautiously. When a two-euro task is opened, those two euros are committed in full, even if it then spends
twenty cents.

The most important part is stopping. Revoking a delegation is not enough if the tasks it opened keep working and spending.
So when the delegation no longer holds, the heartbeat stops on those tasks too. Tasks, costs and history remain. If I want
one to continue, I take it over: from then on it is mine, with the rules of my own tasks.

There is an automatic stop as well. If I cancel a certain number of tasks opened by the CEO, the delegation stops by itself
and does not restart. Starting again takes a new grant.

In the interface there is a "Deleghe" page. At the top it says what a delegation never does. Then it shows the four grades
with their true state: C and D are there, but "not built yet". The form's values are proposals, and none applies on its own.
Before granting, the confirmation repeats everything in words: what the CEO will be able to do, how much it can commit, until
when.

The delegation is off today. Before switching it on we need a G2 record and, in my view, a set of tests with hostile text.
That is the next step.
