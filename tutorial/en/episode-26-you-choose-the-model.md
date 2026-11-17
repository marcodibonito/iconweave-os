# Episode 26 — You choose the model

Planned length: about 10 minutes.

## Goal

By the end of the episode the software no longer depends on a specific AI model. For each agent the owner picks the
model from a catalogue, in Settings. The code knows what data each task touches and where each model would process
it: if they do not match, the choice is rejected. The owner can force it with a reason, and the override stays on
record and expires after 30 days. The first provider wired in is Anthropic, through the direct API and through AWS
Bedrock. No agent calls a model yet: these are the foundations.

## Optimized prompts

### Prompt 1 — Rules, database and the Anthropic adapter

Origin: owner's request of 17/11/2026 ("Start building the first block of models per agent"), on the proposal written
in the D03 card (`docs/schede-decisione-D03-D06.md`), with two owner decisions: the code sets the data class, with an
owner "Force"; the override expires after 30 days. The detailed design was written by the assistant. Run by an agent
on the Opus 5.5 model.

```text
Lay the foundations for models per agent: pure rules, database and the Anthropic adapter. No real call to a model,
no agent using one.

1. Pure rules in packages/core: four data classes (public, internal, confidential, personal), three regions (local,
   EU, United States) and which regions each class allows (confidential and personal only local or EU). A list of
   tasks, each with its agent and its class fixed in code. The code computes a model's region from the route used
   (direct API: United States; Bedrock: EU only with a European region and a European profile), never declared by
   hand. The decision on a call is a pure function: allowed, allowed by override, or denied, with a code.
2. Database: model catalogue (route and identifier immutable, prices with their date), per-agent assignments as
   append-only versions, overrides (mandatory reason, 30-day expiry enforced by the database, revocation), call log,
   new audit event types, three new system actors (CEO, CTO, Research) without permissions. Every constraint has its
   test.
3. Adapter: a common provider interface and the first implementation for Anthropic (direct API and Bedrock) with the
   official SDK, responses checked against a schema, errors translated into our codes, refusals recognised. A single
   entry point for calls that rereads assignment and overrides, checks the emergency stop and the data class, logs
   the call and keeps no transaction open during the network call. A fake provider for tests. Only the worker reads
   the keys.

Verification: typecheck, build, tests and PostgreSQL tests. Report the real outcome.
```

### Prompt 2 — Contracts and API

Origin: same owner's request of 17/11/2026; second part of the first block. Run by an agent on the Opus 5.5 model.

```text
Expose models per agent in the owner's API, under the owner's session.

- Catalogue: list, insert, edit of the allowed fields only; route and model never change (if they do, it is a new
  entry).
- Tasks: list with agent, data class and allowed regions.
- Assignments: per-agent state with the outcome of each task (allowed, forced, denied), history, change with the
  expected version. If a task does not allow the model, the response is a refusal with the exact list of violating
  tasks and nothing changes. With "force", a reason is mandatory and the confirmed list must match the computed one:
  assignment, overrides and audit in the same transaction.
- Overrides: list, immediate revocation, renewal with a new reason.
- Paged call log, and the connection status declared by the worker (never key values).

Zod schemas in packages/contracts. Verification: typecheck, build, tests and PostgreSQL tests. Report the real
outcome.
```

### Prompt 3 — The "Models" page

Origin: same owner's request of 17/11/2026; third part of the first block. Run by an agent on the Opus 5.5 model.

```text
Add the eighth Settings tab, "Models".

- For each agent: model, fallback model, reasoning level and its tasks with the data class and the outcome in words.
  Model change with the expected version.
- If a task does not allow the chosen model, a message says which task, which data and where the model would process
  them, with two choices: "Cancel" and "Force". "Force" asks for the reason and a second confirmation repeating task,
  data, model and region.
- Active overrides flagged by a banner, here, on the agent card and in the Settings summary, with the expiry;
  revocation and renewal. On Home, under "To look at", expired overrides that are blocking calls today.
- Catalogue with the computed region, prices with their date and insertion of a new entry; paged call log;
  connection status.

Texts in Italian, no made-up data. Verification: typecheck, build, tests; check in the browser. Report the real
outcome.
```

## Outline

- **0:00–0:50** · The problem: agents will need a model, but which one? One today, another tomorrow.
- **0:50–2:00** · The idea: the software does not pick the model, the owner does, per agent. The code checks one thing
  only: where the data ends up.
- **2:00–3:30** · Data classes and regions. Six tasks with their class fixed in code. The region is computed from the
  route, never declared.
- **3:30–4:30** · The database: catalogue, versioned assignments, overrides with an expiry enforced by PostgreSQL, call
  log.
- **4:30–5:45** · The call gate: short read, pure decision, row written before the network, fallback only on transient
  errors, emergency stop.
- **5:45–6:45** · The API: the refusal with the exact list of tasks, the override confirmed on that same list.
- **6:45–9:00** · In the browser: the "Models" tab, the "Cancel / Force" panel, the reason, the second confirmation,
  the override banners. The defects found while trying the demo.
- **9:00–10:00** · What is missing: no agent calls a model yet; the second block brings more providers, aggregators and
  the budget.

## Full script

So far the system has read invoices, mail and calendar, and sent emails and notifications. But no agent has thought
yet. Thinking takes an AI model, and that raises an awkward question: which one? Today one is good at writing code,
another is cheaper for sorting mail, another keeps data in Europe. In six months the list will be different.

So the choice we make today is not to choose it in the code. The software does not know which model the CEO or the
CTO will use. The owner decides, agent by agent, from a Settings page. The code takes care of one thing only, which
cannot be left to chance: where the data ends up.

Let's start with the rules, in `packages/core`: pure code, no database, no network. Data comes in four classes:
public, internal, confidential and personal. Models can work in three places: on our own machine, in Europe or in the
United States. The rule is simple: confidential and personal data go only to local or European models.

Then there are the tasks. There are six, and each has its class written in the code: the CEO's briefing touches
confidential data, the CMO's mail triage touches personal data, R&D research only public data. It is not a box you
tick in the interface: if a task changes nature, the code changes, with a review.

And the model's region? That is not typed by hand either. The code computes it from the route. Anthropic's direct API
is in the United States. Amazon Bedrock is in Europe only if the AWS region starts with "eu" and the model identifier
is the European one; in every other case it counts as the United States. When something does not add up, the code
picks the most cautious answer.

With these three ingredients, the decision on a call is a pure function: allowed, allowed because forced, or denied
with a code. No model decides whether a model may be used: that is rule number one of the project.

The database gets five new tables. The model catalogue, where route and identifier never change: if they do, it is a
new entry. Per-agent assignments, append-only, each with its version. Overrides. The call log. And the connection
status, declared by the worker. Three system actors are born too, CEO, CTO and Research, with no permissions at all.

Overrides deserve a minute. The owner decided this: if a task does not allow the chosen model, the message does not
just say "no". It offers two ways, "Cancel" and "Force". Forcing asks for a reason and a second confirmation. The
override applies to that agent, that task and that catalogue entry, stays in the audit, and expires after thirty days.
Exactly thirty days, seven hundred and twenty hours, and PostgreSQL enforces the expiry too, not only the code. It is
renewed only with a new reason. Above all: forcing does not make the processing lawful. You still need the agreement
with the provider and the impact assessment. The override only says: I know what I am doing, and I take
responsibility.

Then the adapter. There is a common interface for all providers, and the first implementation is for Anthropic, with
the official SDK, both direct and on Bedrock. Responses are checked against a schema, errors are translated into our
codes, model refusals are recognised.

On top sits the entry point, the `ModelGateway`. Every call goes through it. First it reads, in a short transaction,
the emergency stop, the agent, the assignment and the overrides. Then it decides with the pure function. If the call
goes ahead, it writes the log row before going to the network, and no transaction stays open during the call. If the
main model is overloaded, rate limited or does not answer, it tries the fallback. If the error is of another kind, it
stops: no blind retries. And the request and response text is never stored.

The API exposes all this to the owner. The most interesting part is changing the model. If a task does not allow it,
the API answers with a refusal containing the exact list of violating tasks, and nothing changes. To force it, you
send the request again with the reason and that same list: if it has changed in the meantime, the override does not
go through. Assignment, overrides and audit are written in the same transaction.

Let's see it in the browser. In Settings there is the eighth tab, "Models". For each agent we see the model, the
fallback, the reasoning level and the task table, with the data class and the outcome in words. I pick for the CMO a
model on the direct API, that is in the United States, and save. Here is the panel: two tasks do not allow it, offer
drafts and mail triage, because they touch personal data. I can cancel. Or I press "Force": the reason field appears.
I write the reason, and the second confirmation repeats task, data, model and region, before "Force for 30 days".

While trying this page I found two defects. In the demo the made-up models did not have valid identifiers, and saving
stopped before the panel. And after the confirmation the panel stayed open with an empty field. The agents fixed them,
and each has its automated test, so they will not come back. That is why every delivery is also checked by eye, not
only by tests.

Active overrides show up in a banner, here, on the agent's card and in the Settings summary, with the expiry date.
Expired ones that block calls today also appear on Home, under "To look at".

What is missing? A lot, and it should be said. No agent calls a model yet, and no real call has been made. The chosen
provider, decision D03, is still open. The next block will bring an OpenAI-compatible adapter, which also opens the
door to aggregators like OpenRouter, budget reservation, model comparison and a Telegram alert when an override is
about to expire. But from today, when an agent thinks, we will know with which model, where, and why.
