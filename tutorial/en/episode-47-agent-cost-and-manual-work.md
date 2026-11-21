# Episode 47 — What an agent costs compared with doing the work by hand

Expected length: about 10 minutes.

## Goal

By the end of the episode we know what each agent result costs and can compare it with the same work done by hand. The
owner rates the agents' reports (accepted, needs rework, rejected) and states how long the same work would take them.
The code does the maths and says when the data is not enough. No model takes part in this calculation.

## Optimised prompts

### Prompt 1 — Cost per accepted result and comparison with manual work

Source: owner request of 21/11/2026 («Ok, continuiamo», chose «Agent cost vs manual work»).
References in the baseline:
- section 26, the indicators «Cost per accepted task», «Task success rate», «Rework rate» and «Human intervention rate»;
- calculation rules: unit cost «not determinable» without accepted results, no percentage without its denominator, human
  time shown separately;
- Sprint 4: «cost per task compared with the manual baseline»;
- Sprint 0: the manual baseline includes preparation, review and rework.

Rules 1 and 11 apply. The detailed design was written by the assistant. Run by an agent using the Opus 5.5 model.

```text
Measure what agent results cost and compare them with manual work. No model and no real call: only reads and
calculations in code.

1. Owner verdict on every completed report: accepted, needs rework or rejected, with an optional note.
   The verdict can change, but history is kept: append-only, the latest one counts. No agent can give a verdict.
2. Manual reference per task, stated by the owner:
   - minutes per result, including preparation, review and rework;
   - an optional hourly cost;
   - a description of the sample and a reason.
   The reference has append-only versions and no proposed value.
3. Indicators per task and per period (month or year, Rome time zone):
   - reports requested, completed and rated;
   - acceptance rate and rework rate;
   - cost charged and reserved;
   - cost per accepted result;
   - equivalent manual cost and the estimated difference.
   Below the minimum sample, with no accepted results or without a reference, the value is null with its reason, never
   zero. The owner's time stays separate, in minutes, and is never added to costs.
4. Interface:
   - a costs page under reports, with a period and a table per task;
   - a form for the manual reference, with a confirmation;
   - verdict buttons on the page of every completed report.
   No word such as «saving» without the reference and the sample that support it.

Check: typecheck, build, tests and PostgreSQL tests; test in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · Agents cost little per call. But what does a result that is really useful cost?
- **1:00–3:00** · The owner's verdict: accepted, needs rework, rejected.
- **3:00–5:00** · The manual reference: how many minutes doing it yourself would take.
- **5:00–7:00** · The code's maths: cost per accepted result, rates, estimated difference, and when the data is not
  enough.
- **7:00–9:30** · In the browser: rate a report, state the reference, read the costs page.
- **9:30–10:00** · Measure before saying it pays off.

## Full script

Every call to a model costs a few cents, and the system already records them. But a report that is useless, or that has
to be redone, still costs money. The right question is a different one: what does a result the owner really accepts
cost? And what would it cost to do it by hand?

To know that we need two things only the owner can give. The first is the verdict: for every completed report they say
whether it is accepted, needs rework or is rejected. They can change their mind, but the history stays. No agent rates
its own work.

The second is the manual reference. For every task the owner states how many minutes the same work would take them,
counting preparation, review and rework. They can add an hourly cost and describe the sample they measured. The system
proposes no value.

With this data the code does the maths per task and per period: how many reports were requested, completed and rated,
how many accepted and how many need rework. It works out the cost charged and the cost per accepted result, the
equivalent manual cost and the difference.

When the data is not enough it says so: with few verdicts, no accepted results or no reference the value is missing,
with its reason. Never zero, never a percentage without its denominator. And the owner's time stays separate, in
minutes.

In the browser we rate a report, state the reference for a task and open the costs page. The rule is simple: measure
first, then say whether it pays off.
