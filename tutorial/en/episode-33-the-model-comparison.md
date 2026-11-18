# Episode 33 — The model comparison

Planned length: about 10 minutes.

## Goal

By the end of the episode the owner can compare two or more catalog models on the same work cases, with made-up data,
and gather the evidence to choose the provider (D03). The cases live in the code: a lead to qualify, an offer draft,
mail triage, a summary from given sources, an economic report. Before starting you see the maximum cost and set a cap
for the comparison. Every answer goes through automatic checks for serious errors; then the owner grades it blind,
without knowing which model answered. The system summarizes and does not choose: the decision stays with the owner.

## Optimized prompts

### Prompt 1 — Model comparison: cases, run, blind grading and page

Origin: owner's request of 18/11/2026 ("ok, let's do the model comparison"). The baseline (section 21) asks for a
comparison of at least two candidates, on the same cases, with synthetic data; the D03 card
(`docs/schede-decisione-D03-D06.md`) proposes the six cases and a one-off cap of €100. The detailed design was written
by the assistant. Run by an agent on the Opus 5.5 model.

```text
Add the model comparison for decision D03. No real calls during development.

1. Cases in the code, with only made-up, reviewed data: lead qualification, offer draft, mail triage, summary from
   given sources, economic report; two inputs per case. For each: response schema, automatic checks for serious errors
   (invented numbers, sources not given, actions the system does not take, wrong label where the right answer is
   known) and a grading grid. The Issue with tests stays out until D01 is decided, said in words.
2. The owner picks at least two catalog entries and the cases, sees the maximum cost per entry and in total, and sets
   a comparison cap. Calls go through the model gate with the chosen entry, no fallback, within the general spending
   cap; once the comparison cap is reached no further call starts. No automatic retries, emergency stop respected, no
   transaction open during the network call.
3. Blind grading: answers shown as "Model A, B, C" in a saved random order; names are revealed once grading is done or
   on request, and that is recorded.
4. Summary per entry: checks passed, serious errors, average grade per case, time, tokens and estimated cost. The
   system declares no winner.
5. API and "Comparison" page under Models: list, new comparison with confirmation, progress, grading and summary.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

### Prompt 2 — The worker does not crash on an outdated database

Origin: owner's request of 18/11/2026 ("Yes, fix it here"). The worker stopped at startup because the new code looked
for a table from migration 0026, not yet applied. Run by an agent on the Opus 5.5 model.

```text
At startup the worker must not stop if the database is not up to date or a cleanup step fails.

1. At startup, worker and API compare the repository's migrations with those applied in the database: if some are
   missing, one warning line in Italian with how many and the command to run (pnpm db:migrate), without queries or
   parameters.
2. Startup cleanup steps (closing abandoned runs, expiring reports and comparisons) are independent: if one fails, a
   log warning with the step's name and the SQLSTATE code, and the others go on.
3. Tests covering both cases.

Verification: typecheck, build, tests and PostgreSQL tests. Report the real outcome.
```

## Outline

- **0:00–1:00** · Today the agents run on a model picked in a hurry. D03 asks to choose it with evidence.
- **1:00–3:00** · The cases: made-up data, two inputs per case, schema, serious errors, grid. Why the Issue waits.
- **3:00–4:30** · Maximum cost before starting, comparison cap, general cap. No fallback: we measure that model.
- **4:30–6:00** · The automatic checks: what the code can tell on its own and what it cannot.
- **6:00–8:30** · In the browser: new comparison, progress, blind grading, names revealed, summary per entry.
- **8:30–10:00** · What is left: running it on the real candidates and deciding D03.

## Full script

Today the CTO and the CEO use a model we picked because it was at hand. It works, but the baseline asks for more:
before choosing the provider, a comparison of at least two candidates, on the same cases, with made-up data. That is
decision D03, and today we build the tool to make it.

The cases live in the code and are the ones from the D03 card: a lead to qualify, an offer draft, an email to triage, a
summary from given sources and an economic report. Each has two inputs, all made up: no real customer leaves from here.
For each there is the response schema, the list of serious errors and a grading grid. The sixth case, the Issue with
tests, waits for the pilot repository: the page says so.

Before starting, the owner picks the models and the cases, and sees how much it can cost at most, entry by entry. They
set a cap for this comparison, on top of the general cap: when the next call does not fit, it does not start. And there
is no fallback: if a model does not answer, it is noted. We are measuring that model, not another.

Every answer goes through automatic checks. The code can tell whether the schema is respected, whether a number appears
that was not in the input, whether a source is cited that was never given, whether the model claims to have sent
something, and whether the mail label is the right one. What the code cannot tell, whether the draft is good, the owner
says with a grade.

Let's see it in the browser. Grading is blind: the answers are called Model A, B and C, in a random order. Names are
revealed when grading is done, or earlier on request, and that is recorded. The summary lines up, for each entry,
checks passed, serious errors, average grades, times, tokens and cost. The system declares no winner.

What is left? Running it on the real candidates, with the keys the owner creates in their own terminal, and then
deciding D03.
