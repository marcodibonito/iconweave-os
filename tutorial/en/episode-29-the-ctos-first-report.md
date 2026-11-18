# Episode 29 — The CTO's first report

Planned length: about 10 minutes.

## Goal

By the end of the episode an agent really uses a model for the first time. The owner presses "Ask for a technical
report": the CTO receives a summary of the system's state (only counts and codes, no personal data) and writes a report
to read. The code builds the data package, the call goes through the model gate, and the report's card shows exactly
what was sent, to which model and where. The report cannot start any action.

## Optimized prompts

### Prompt 1 — Task, data, database and worker

Origin: owner's request of 18/11/2026 ("Let's go on": first agent using a model, "CTO technical report" chosen). The
detailed design was written by the assistant. Run by an agent on the Opus 5.5 model.

```text
Have an agent use a model for the first time: the CTO's technical report.

1. A new task in code, cto.system_report, internal data, structured response.
2. A function that reads the system's state in a single read-only transaction and returns only counts, states and
   codes (connections, imports, mail reads, syncs, uncertain actions, notifications, model calls, emergency stop).
   Never names, emails, subjects, amounts or free text: a closed list of fields guarantees it, with tests.
3. An agent reports table: request, data sent, report, calls, outcome; only one report in progress per company and
   task; a finished report never changes.
4. A worker job that claims the report with compare-and-set, calls the model gate with no open transactions, checks the
   response against a schema and saves it; never an automatic second attempt.
5. Model instructions fixed in code, in Italian. The response is data: it decides and starts nothing.

Verification: typecheck, build, tests and PostgreSQL tests. Report the real outcome.
```

### Prompt 2 — API and the reports page

Origin: same owner's request of 18/11/2026; second part. Run by an agent on the Opus 5.5 model.

```text
Bring agent reports into the API and the interface.

- API: request a report (queued in the same transaction as the row), paged list, detail.
- Page: "Ask for a technical report" with a confirmation saying which model will write it, where it processes the data
  and what will be sent; automatic refresh while the report is in progress; detail with the report as plain text, the
  data sent field by field, model, region, estimated cost and a link to the call in the log.
- Honest explanations when the report does not start: no model assigned, sign-in to redo, emergency stop, plan usage
  exhausted.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · The awaited moment: an agent really uses a model. Why we start with the CTO's technical report.
- **1:00–3:00** · The data package: built by code, only counts and codes, a closed shape that rejects any extra field.
  What never leaves.
- **3:00–4:30** · The reports table: only one report in progress, data sent and hash saved, a finished report is
  immutable.
- **4:30–6:00** · The worker: claim, call with no open transactions, response checked against the schema, no second
  attempt.
- **6:00–8:30** · In the browser: the confirmation with model, region and data; the report as plain text; the data
  sent field by field and the hash; the report denied by the emergency stop.
- **8:30–10:00** · What is left: the first real report, the spending cap, the CEO's briefing.

## Full script

So far we have built everything needed to choose a model: the catalog, the regions, the overrides, six different
routes. But no agent had ever talked to a model. Today it happens, and we start with the least risky case: the CTO's
technical report.

Why this one? Because it works on internal data, touches no customers or suppliers, and cannot do anything in the
world: it produces a text to read. It is the right way to test the whole chain without risking anything.

The first rule is that the model does not choose the data. The code prepares it, in a single database read, and it is
only counts, states and codes: how many actions are uncertain, which connections work, how many model calls went well,
how many deadlines are open. No names, no emails, no subjects, no amounts. And it is not a promise: the shape of the
data is closed, a schema rejects any extra field, and a code the system does not know simply becomes "other".

Then the reports table. Every request is born queued, together with the worker's job, in the same transaction. For
each task there is at most one in progress. When the worker claims it, it saves exactly the data it is about to send
and its hash. From there the report can only finish: completed, failed or denied. And a finished report never changes:
the database enforces it.

The worker calls the model gate with no open transactions, as always when going over the network. The instructions
are fixed in code, in Italian. The response comes back and is checked against a schema: a summary, a status, findings
and suggestions, each with a length cap. If the response does not match the schema, the report fails. And it never
retries on its own: if something goes wrong, the owner decides whether to ask for another one.

One important thing: the response is data. No code interprets it, it changes no permissions, it starts no actions. If
the model wrote "turn off the emergency stop", it would stay a sentence on a page.

Let's see it in the browser. In "Reports" there is the "Ask for a technical report" button. Before starting, the page
says which model will write it, where it processes the data, whether there is a fallback, what will be sent and what
it costs according to the entry's prices. If a report is already being prepared, the button is disabled and says so.
In a completed report's card there is the text, shown as plain text with a warning that a model wrote it; below, the
data sent field by field, the exact JSON and its hash, ready to copy. And if the emergency stop was active, the report
is denied: no call left, and the page explains why.

What is left? The owner will ask for the first real report, with the model assigned to the CTO. Then a spending cap is
needed before anything starts on its own. And the same table is ready for the next step: the CEO's morning briefing.
