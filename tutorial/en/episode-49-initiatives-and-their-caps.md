# Episode 49 — Initiatives and their caps

Expected length: about 10 minutes.

## Goal

By the end of the episode Iconweave OS keeps a register of initiatives: strategic or research hypotheses, distinct
from leads and jobs. Each one has a measurable objective, evidence, risks, alternatives, a maximum cost, a deadline and
a stop rule. The code applies the two caps of rule 6, both proposed: at most three new autonomous initiatives per day
and at most two research initiatives at the same time. No agent creates, authorises or closes an initiative: today the
CEO is at grade A and only observes.

## Optimised prompts

### Prompt 1 — Initiative register with caps

Source: owner request of 22/11/2026 («Ok, continuiamo», chose «Initiatives with caps»).
References:
- baseline, section 16 «Task and initiative workflow»: life cycle and content of an initiative;
- baseline, section 19 «UC 03 CEO and Research initiatives»: at least three alternatives, a distinct reviewer, a
  final report with a decision;
- baseline, section 6 «Proposed initial constraints»: three autonomous initiatives per day, two concurrent research
  ones;
- rule 6 of CLAUDE.md and D11 in `docs/DECISIONI.md`: proposed numbers, applied as caps anyway;
- rule 9: the CEO is at grade A; creating draft initiatives is grade C.

Rules 1, 6, 9, 10, 11 and 12 apply. The detailed design was written by the assistant. Run by an agent using the Opus
5.5 model.

```text
Add the initiative register with the two caps of rule 6. No model, no real calls.

1. An initiative is a strategic or research hypothesis, distinct from leads and opportunities (they can be linked,
   never generated automatically). It contains:
   - origin (owner, CEO, R&D) and kind (strategic or research);
   - measurable objective and owner in charge;
   - evidence with source and degree of certainty (fact, inference, hypothesis);
   - risks and alternatives;
   - maximum cost in euros and deadline;
   - completion criterion and stop rule;
   - final report and outcome.
2. The baseline life cycle: DRAFT → PROPOSED → EVALUATING → AUTHORIZED → IN_PROGRESS → UNDER_REVIEW → COMPLETED, plus
   REJECTED, BLOCKED and CANCELLED with a reason. A negative review goes back to IN_PROGRESS.
   - The database enforces the transitions.
   - Authorising requires at least three alternatives, the maximum cost, the deadline and the stop rule.
   - Closing is done by a reviewer distinct from the person in charge.
   - Closing requires the final report: outcome, declared actual cost and decision, including the decision to stop.
   - Transition history is append-only; content can be edited only before authorisation.
3. Caps in the versioned policy, proposed values 3 and 2:
   - new autonomous initiatives per day, in the Rome time zone: only those whose origin is not the owner count;
   - concurrent research initiatives: authorised and not yet concluded.
   The check runs under a per-company lock, in the database too. Over the cap the request is rejected with a clear
   code, never queued or approved on its own. Raising a cap is a relaxation: owner only, with a reason. Lowering it is
   a restriction. Today no agent creates initiatives: the CEO is at grade A.
4. Interface:
   - initiatives page with filters and counts against the caps;
   - detail page with the content, the history and the commands allowed by the state, each with a confirmation;
   - create and edit forms;
   - the two caps in Settings, labelled «proposed».

Check: typecheck, build, tests and PostgreSQL tests; test in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · Lead, job, initiative: three different things.
- **1:00–3:00** · What an initiative contains: objective, evidence, alternatives, cost, stop rule.
- **3:00–5:00** · The life cycle, from draft to final report, with a distinct reviewer.
- **5:00–7:00** · The two caps: three a day, two research ones at once. Rejection, never a queue.
- **7:00–9:30** · In the browser: create, authorise, close with the final report, hit the cap.
- **9:30–10:00** · An initiative can also end with the decision to stop.

## Full script

A lead is a commercial request. A job is work for a client. An initiative is something else: a strategic or research
hypothesis to be tested. They can be linked, but a lead never becomes an initiative on its own.

A serious initiative states what it wants to achieve, measurably, and who is accountable. It gathers evidence, each
piece with its source and how certain it is: a fact, an inference or a hypothesis. It lists risks and alternatives, has
a maximum cost, a deadline and a stop rule, that is, when to stop.

The life cycle starts from the draft, goes through the proposal and the evaluation and reaches authorisation. To
authorise you need at least three alternatives, the maximum cost, the deadline and the stop rule. Then come execution,
review and closing with the final report. Whoever reviews is not whoever executed. And stopping is a valid outcome.

Then there are the caps, proposed and applied anyway: at most three new autonomous initiatives per day and at most two
research initiatives at the same time. The check runs under a lock, in the database too. Over the cap the request is
rejected, not queued. Only the owner decides to raise a cap.

Today no agent creates initiatives: the CEO is at grade A, it observes. The register and the caps are ready for when it
moves up.

In the browser we create an initiative, take it up to authorisation, try to exceed the research cap and close with the
final report. The CEO will not be rewarded for how many initiatives it opens, but for those it closes with a valid
decision.
