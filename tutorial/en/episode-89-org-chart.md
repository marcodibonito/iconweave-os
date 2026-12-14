# Episode 89 — The agents' org chart

Expected length: about 10 minutes.

## Goal

By the end of the episode the owner opens a single page and sees the five agents as a team: the CEO at the top, the
four departments below. For each one they see open and blocked tasks, subtasks, messages waiting for an answer, the
month's spending against its cap, the assigned model, the delegation that covers it and the latest activity. The page
only reads: it changes nothing, calls no model and adds no tables.

## Optimised prompts

### Prompt 1 — The team on one page

Origin: the owner's choice of 14/12/2026 ("Agents' org chart", towards Paperclip-like autonomy); baseline sections 6
(autonomy grades), 8 (the CEO coordinates the departments) and 26 (metrics); episodes 20 (models per agent), 62 (tasks
and heartbeat), 80 (delegations), 85, 86 (per-agent cap), 87 (conversation) and 88 (subtasks); rules 1, 9 and 11.

> The latest episodes gave the agents tasks, heartbeat, subtasks, conversation, spending caps and delegations, but each
> lives on a different page. Add a read-only overview of the team.
>
> 1. **One read**: a function in the database package reads, in a `repeatable read, read only` transaction and with a
>    few aggregate queries, for every agent in the registry (`ceo`, `cfo`, `cmo`, `cto`, `rnd`): agent status, assigned
>    and fallback model, tasks by status, blocked tasks, subtasks (as child and, for the CEO, as parent), owner messages
>    waiting for an answer, CEO proposals to accept, the Rome month's spending (charged and reserved) with the agent's
>    cap and the general one, the active delegation covering it, the latest report and task update with their outcome,
>    recent heartbeat skips by reason. Only counts, codes, dates and sums; no model text, no client names. The numbers
>    must match those of the existing pages, so reuse their functions where they exist.
> 2. **Relations**: the CEO coordinates, the departments execute; links between agents come from open subtasks (CEO
>    parent, department child) and from delegations, never invented.
> 3. **Signals**: for each agent, from a closed set of codes, what needs attention (stopped by the cap, close to the
>    cap, no model, blocked tasks, messages waiting over 24 hours, proposals to decide, heartbeat skipping, delegation
>    suspended or expired). A pure rule, no word judging how good the agent is.
> 4. **API**: `GET /agents/overview` under the owner's session, company from the session, Zod schemas in contracts.
> 5. **Interface**: page `/squadra` (an entry in the Day group): the CEO at the top and the four departments below, one
>    card per agent with the numbers, the signals in words and links to the real pages with filters (agent's tasks,
>    waiting, blocked, spending, model, delegations); lines between the CEO and the departments with the number of open
>    subtasks; at 375 px the cards in a column; live updates with the existing topics; a demo in `/anteprima-stile`.
> 6. **Tests**: signal rule, read on real PostgreSQL (other company excluded, numbers equal to the existing pages), API,
>    interface; the page writes nothing.

## Outline

- **0:00 – 1:30** The problem: everything needed to follow the agents exists, but on ten different pages.
- **1:30 – 3:00** One read: the same numbers as the other pages, because they come from the same functions.
- **3:00 – 4:30** What we see of each agent, and what we never see: texts, titles, names.
- **4:30 – 6:00** Links between the CEO and the departments: open subtasks and delegations, never invented.
- **6:00 – 7:30** Signals: a closed list of facts, each with its link, no judgement.
- **7:30 – 10:00** The "Team" page on desktop and phone, and the choices to confirm.

## Full script

In the latest episodes the agents learned many things: they have tasks and a heartbeat that brings them back to work,
the CEO splits work into subtasks, the owner talks with them inside a task, each one has a spending cap and the CEO can
hold a delegation. All of this works, but to understand how the team is doing you had to open ten pages. Today we put
them together in one: the "Team" page.

The first choice is that this page only reads. It changes no status, writes nothing to the audit, calls no model and
adds no tables. It is a snapshot of the team taken in a single read-only transaction.

The second choice is that the numbers must be the same as elsewhere. If the spending page says the CFO spent six euros
eighty, the team page must say six euros eighty. That is why the read does not redo the sums: it uses the same functions
as the task summary, the per-agent cap, the heartbeat and the delegations. And the tests check it by comparing the
answers of the different routes.

What do we see of each agent? The assigned model and the fallback, tasks by status, open subtasks, the owner's messages
waiting for an answer, the month's spending against its cap, delegations, the latest report and the latest update with
their outcome, and heartbeat skips still in progress. What do we never see? Text written by models, task titles, client
names. Only counts, codes, dates and amounts. A test puts recognisable texts in the database and checks they never
appear in the answer.

At the top of the page sits the CEO, below the four departments. Between them there are links, but they are not drawn
at random: a link says how many of the CEO's open subtasks are assigned to that department and whether a valid
delegation covers it. With no subtasks and no delegations, the link says zero.

Then the signals. They are a closed list of facts: the agent is stopped by its cap or close to it, has no model, has
blocked tasks, has messages waiting for more than twenty-four hours, the CEO has proposals to decide, the heartbeat is
skipping, a delegation is suspended or expired. Each signal leads to the page where it gets resolved. There is no score
of how good the agent is: the page describes, it does not judge.

On a computer, when there is room, lines connect the CEO to the departments. On a phone the cards go in a column and the
link to the CEO stays written inside the department's card. We tried the demo at three hundred and seventy-five pixels:
nothing scrolls sideways.

Some choices remain to confirm: the twenty-four-hour and eighty per cent thresholds are proposals; the heartbeat signal
does not light up when the reason is "nothing new" or "update in progress"; and with the "Team" entry the Day group
reaches nine entries, which are a bit narrow on a phone.
