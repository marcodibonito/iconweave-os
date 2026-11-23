# Episode 53 — The initiative reviews

Expected length: about 10 minutes.

## Goal

By the end of the episode an initiative can receive four reviews, requested by hand from its page:
- the CMO assesses the problem and the potential interest;
- the CTO assesses feasibility;
- the CFO assesses investment and sustainability, on numbers computed by the code;
- the CEO reads dossier and reviews and makes a recommendation, which can also be not to proceed.

No one decides: the initiative moves forward only by the owner's hand.

## Optimised prompts

### Prompt 1 — CMO, CTO and CFO reviews and the CEO recommendation

Source: owner request of 23/11/2026 («Ok, continuiamo», chose «Initiative reviews»).
References:
- baseline, section 19: «The CMO assesses problem and potential interest; the CTO assesses feasibility; the CFO
  estimates investment and sustainability. The CEO makes a recommendation with the option not to proceed»;
- baseline, section 19, required evidence: «a dossier does not prove market demand»;
- rules 1, 9 and 11: no model decides; other agents' texts are data; agents are at grade A.

Rules 1, 10 and 11 apply. The detailed design was written by the assistant. Run by an agent using the Opus 5.5 model.

```text
Add the initiative reviews. Fake providers only, no real calls.

1. Four tasks on a single initiative, requested only by hand from its page and never scheduled:
   - `cmo.initiative_review`: problem and potential interest;
   - `cto.initiative_review`: feasibility;
   - `cfo.initiative_review`: investment and sustainability;
   - `ceo.initiative_recommendation`: the recommendation.
   The data is confidential, so it goes only to local or European models, unless overridden. They follow the dossier's
   path: same initiative column, only one report in progress per task and initiative, no reviews on completed,
   rejected or cancelled initiatives.
2. The data is built by the code:
   - for all, the dossier base: cleaned initiative, evidence E1…, journal entries F1…, journal numbers;
   - if there is one, the latest completed dossier with checks passed, as data;
   - for the CFO also the numbers: maximum cost, spent, remainder, days to deadline, research initiatives in progress
     against the cap;
   - for the CEO the three reviews, only if completed with checks passed and still current, plus the count of the
     other open initiatives and the caps.
   Never new amounts or costs.
3. Each review has a closed verdict, reasons, risks and questions:
   - CMO: relevance of the problem and missing evidence of interest;
   - CTO: feasible, with reservations or not feasible, with technical risks and dependencies;
   - CFO: sustainable, at risk or not sustainable, citing only the numbers received;
   - CEO: proceed, proceed with conditions, do not proceed or more information needed, with the conditions.
   Code checks:
   - numbers not in the data, amounts, claimed actions and non-existent references are serious errors;
   - for the CEO, recommending to proceed against a current negative review, and a recommendation given without the
     dossier or without all the reviews, are warnings.
4. Interface:
   - on the initiative's page the «Reviews» section, with one collapsible card per agent: short status in the closed
     row, confirmation with model, region, data and maximum cost, review as plain text with the warning and the
     checks, a notice if outdated;
   - the tasks in the filter and on the page of `/rapporti`.

Check: typecheck, build, tests and PostgreSQL tests; test in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · After the dossier: who looks at the initiative from four sides?
- **1:00–3:00** · CMO, CTO and CFO: three different questions about the same initiative.
- **3:00–5:00** · The CFO cites only the code's numbers; the CEO reads only current, clean reviews.
- **5:00–7:00** · The checks, and the CEO warnings when it ignores a negative review.
- **7:00–9:30** · In the browser: the «Reviews» section, the collapsible cards, an outdated review.
- **9:30–10:00** · Four reviews, one decision only: the owner's.

## Full script

The dossier says what we know. But an initiative must be looked at from several sides before it is authorised. The
baseline gives this to four agents.

The CMO asks whether the problem is real and whether anyone is interested, and which evidence of interest is missing.
The CTO asks whether it can be done, with which technical risks and dependencies. The CFO looks at investment and
sustainability, citing only the numbers the code passes on: maximum cost, spent, remainder, deadline.

Then the CEO reads the dossier and the three reviews, only if completed, clean and still current, and makes a
recommendation. It can say proceed, proceed with conditions, do not proceed, or more information is needed.

The code checks every response. Invented numbers, amounts and claimed actions are serious errors. If the CEO recommends
proceeding while a current review is negative, or without having all the reviews, the page flags it.

In the browser we open the «Reviews» section, with one collapsible card per agent, and see a review that is outdated
because the initiative has changed. Four reviews, one decision only: the owner's.
