# Episode 44 — The offer's outcome

Planned length: about 10 minutes.

## Goal

By the end of the episode every deal has its outcome record: the road it took from lead to closing, how long it took,
how much the agents cost, how many times the owner had to step in and which margin was expected. An overview page lines
up the indicators the baseline asks for the first use case. The code computes everything, no model. The actual margin
cannot be measured yet, and the page says so.

## Optimized prompts

### Prompt 1 — Deal outcome and indicators

Origin: owner's request of 21/11/2026 ("Ok, let's go on", chose "Offer outcome"). References: the baseline, section 17
(UC 01: "CRM and outcome (evidence and metrics)"; KPIs: qualification time, cost per accepted offer, conversion,
expected versus actual margin, human interventions per case; "a proposal ready for approval … is not booked as
revenue"), and rule 1. The detailed design was written by the assistant. Run by an agent on the Opus 5.5 model.

```text
Add the deal outcome and the first use case's indicators. Only reads and code calculations, no model, no real calls.

1. The closing date: a won or lost deal records when it closed, set by the database; deals closed earlier stay without
   a date and the page says so.
2. A deal's outcome, computed on read and never stored:
   - the road with its dates: lead arrival, first qualification, estimate, opinion, assessment, versions, first
     sending, closing;
   - the times: qualification, from arrival to first sending, from first sending to closing;
   - the agents' cost in exact euros, per task: charged and still reserved;
   - the owner's interventions: versions created, consents decided, reports requested by hand;
   - the expected margin of the sent version, as the code already computes it;
   - the actual margin: "not measurable yet", with the reason (no recorded hours).
3. The indicators per year: conversion, cost per accepted offer, average qualification time, interventions per deal,
   average expected margin of the won deals. Never an average on insufficient data: the reason in words.
4. On the deal card the "Outcome" section; in the CRM the indicators page, with links to the deals counted.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · The first use case ends with the outcome: evidence and metrics.
- **1:00–2:30** · A missing date: when a deal closes.
- **2:30–5:00** · A deal's outcome: road, times, agents' costs, interventions.
- **5:00–6:30** · Expected and actual margin: why the second cannot be measured today.
- **6:30–8:30** · The year's indicators and the rules against averages on little data.
- **8:30–10:00** · In the browser: the "Outcome" section and the indicators page.

## Full script

The baseline's first use case does not end when the offer is sent. The last step is called "CRM and outcome": evidence
and metrics. Today we add it.

To begin with, a simple piece of data was missing: when a deal closes. From today, when we mark it won or lost, the
database records the date. Deals closed earlier do not have it, and the page says so instead of making it up.

A deal's outcome tells its road: when the lead arrived, when the CMO qualified it, when the CTO's estimate, the CFO's
opinion and the CEO's assessment came in, when the first offer went out and when it closed. The times come from these
dates. Then the costs: how much the agents spent on models for this deal, task by task, in exact euros. And the owner's
interventions: how many versions they wrote, how many consents they decided, how many reports they asked for.

The expected margin already exists: the code computes it on the sent version. The actual margin does not, because to
measure it you need the hours actually worked, and today the system does not record them. The page writes "not
measurable yet" and says why.

The year's indicators are the baseline's: conversion, cost per accepted offer, qualification time, interventions per
deal, expected margin. With little data an average misleads, so the code does not compute it and explains why.

In the browser we see the "Outcome" section on the deal card and the indicators page in the CRM.
