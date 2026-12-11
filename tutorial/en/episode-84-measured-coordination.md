# Episode 84 — Coordination across departments, measured

Expected length: about 10 minutes.

## Goal

By the end of the episode the Go/No-Go item "Coordination of several departments based on verified economic and
operational data" is no longer "not measured". The system measures it from what already exists: commercial chains (CMO,
CTO, CFO and CEO on the same opportunity, episode 82), their checks, the margin computed by code and the owner's verdict
on the CEO assessment. The code shows the data and never says whether the gate is passed.

## Optimised prompts

### Prompt 1 — The coordination evidence

Source: baseline, section 28 (acceptance checklist: "coordination of several departments based on verified economic and
operational data"; G4), section 2 (business criteria: "a process involving at least two departments coordinated by the
CEO without human instructions for each step"), section 27 (T14: "Real lead and two-department process: artefacts,
estimates, consents and final accounts linked"); rules 1, 9 and 11; the owner's choice of 11/12/2026, "Measured
coordination".

> In the Go/No-Go dossier the `cross_department` item has no evidence and is "not measured", yet since episode 82 the
> commercial chain makes several departments work in sequence on the same opportunity with a single click by the owner.
>
> 1. **A new system evidence item** in G4, `CROSS_DEPARTMENT_COORDINATED`, computed on read over the last
>    `GATE_CROSS_DEPARTMENT_DAYS` = 90 days (proposed value). A chain counts as coordinated when it reached "ready for
>    consent", at least two departments besides the CEO worked on it, all steps completed with checks passed (operational
>    data: CTO estimate; economic data: code-computed margin and CFO review), and the owner judged the CEO assessment
>    "accepted" (the data is verified by a human, not only by code). No chain in the period ⇒ not assessable; chains
>    present but none meeting every requirement ⇒ not met, with the nearest reason (none ready, verdict missing or other
>    than "accepted"). Counts only in the facts, no text.
> 2. **The T14 link**: the facts also count how many of those chains later had the offer sent with consent and a readable
>    final account; informative only, it does not change the outcome.
> 3. **The Go/No-Go**: the `cross_department` item is tied to the new evidence; an earlier record sees it as "added", not
>    as a change. The record guide has a remedy for each new reason, linking to `/crm/catene` and the reports to judge.
> 4. **No migration** if the tables suffice; no verdict words; demo in `/anteprima-stile`.
>
> The item "initiative followed within delegation" stays "not measured": there is no delegation for initiatives yet.

## Outline

- **0:00 – 1:30** A Go/No-Go item still "not measured": coordination across departments.
- **1:30 – 3:30** What the baseline asks: several departments, economic and operational data, verified, without instructions for each step.
- **3:30 – 6:00** The rule: chains that reached the end, at least two departments, checks passed, and the owner's verdict.
- **6:00 – 7:30** The reasons, and the ones that do not exist: why the code does not invent impossible cases.
- **7:30 – 9:00** T14 as information, earlier records and the guide's remedies.
- **9:00 – 10:00** What stays "not measured", and why.

## Full script

The Go/No-Go dossier has eleven items. One still said "not measured": coordination of several departments based on
verified economic and operational data. Today we measure it, without adding tables: the data is already there.

Since episode 82 there is the commercial chain. The owner starts it on an opportunity with one click, and the CMO, the CTO,
the CFO and finally the CEO work in sequence. That is exactly what the baseline asks in its business criteria: a process
with at least two coordinated departments, without human instructions for each step.

The new evidence item sits in gate G4 and looks at chains started in the last ninety days, a proposed value. A chain counts
as coordinated if it reached the end, up to the CEO assessment; if every report completed with no serious errors in the
checks; if at least two departments worked on it; and if it has the CTO estimate, the operational data, and the CFO review
of the margin computed by code, the economic data.

But the baseline says "verified". Code checks are not enough: a person is needed. So the last requirement is the owner's
verdict on the CEO assessment, and it must be "Accepted". The record guide says it plainly: give the verdict you really
think, not one that makes the data appear.

With no chain at all, the evidence cannot be assessed. With chains but none reaching the end, or with the CEO assessment
not judged or not accepted, the evidence says which of these reasons is closest. There are no reasons for checks or
departments: a chain that reaches the end always has them, because it stops earlier otherwise. The code does not invent
cases that cannot happen; if one ever did, a separate count would show it.

Test T14 also asks that the process reaches consents and final accounts. So the facts count, for information only, how
many coordinated chains then had the offer sent with the owner's consent.

A record signed before today did not know this evidence: the dossier shows it as added, not as a change. Only one item
stays "not measured": an initiative followed within a delegation, because a delegation for initiatives does not exist yet.
