# Episode 38 — Estimate and margin

Planned length: about 10 minutes.

## Goal

By the end of the episode, for a deal, the CTO estimates the work: solution, phases with minimum and maximum days,
dependencies and risks. The code turns days into cost with the internal daily cost declared by the owner and compares
it with the total of each offer version: the margin, minimum and maximum, with a warning below the chosen threshold.
No model decides prices or margins: the CTO estimates, the code computes, the owner decides.

## Optimized prompts

### Prompt 1 — CTO estimate and margin check

Origin: owner's request of 19/11/2026 ("Ok, let's go on", chose "CTO estimate and margin"). The baseline (section 17,
UC 01: "CMO qualifies, CTO estimates, CFO margin"; exception "Insufficient margin: back to estimate and review") and
rule 1. The detailed design was written by the assistant. Run by an agent on the Opus 5.5 model.

```text
Add the CTO's estimate on a deal and the margin check computed by the code. No real calls.

1. Internal daily cost and margin threshold declared by the owner, versioned (append-only, reason required). No
   default value: without it, the margin is not computed and the page says so.
2. CTO task on a deal, requested by hand: same road as reports (preflight, queue, model gate, spending cap, no second
   attempt). Minimal data: title and stage, need and context from the lead qualification, items of the latest offer
   version without amounts (so the estimate is not anchored to the price). Response: solution summary, phases with
   minimum and maximum days, dependencies, risks, assumptions, confidence. Code checks: out-of-range days, amounts in
   the text, claimed actions.
3. Margin, pure rule: minimum and maximum cost = days × daily cost; margin and percentage on each offer version;
   warning below the threshold. Computed on read, stating which estimate and cost version were used.
4. Deal card: "Ask the CTO for an estimate" with the confirmation (model, region, data, maximum cost), estimate as
   plain text with the warning, margin table per version; warning also in "Prepare sending", without blocking. Page
   for daily cost and threshold.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

### Prompt 2 — Products and work in the price list

Origin: owner's request of 19/11/2026 (chose "Item type" after the real run). The CTO estimated 26–54 days of
development for "Banqueting Pro", which is an annual subscription to a ready product, and the margin came out as a
loss. The price list did not tell a product from work. Run by an agent on the Opus 5.5 model.

```text
Each price-list item declares whether it is a product (subscription, licence, ready service) or work to be done.

1. Item type in the price list, chosen by the owner; existing items stay "to be stated" until they choose. The type is
   copied into offer lines like the rest of the item; hand-written lines declare it.
2. The CTO receives each item's type and estimates only the work: for products at most activation and configuration.
3. The margin compares the work cost with the total of work items only, and shows products separately. Without work
   items, or with items of unstated type, the margin is not computed and the page says so.
4. Price list, offer form and margin table show the type in words.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · The baseline flow: CMO qualifies, CTO estimates, CFO checks the margin.
- **1:00–2:30** · Internal daily cost: declared by the owner, versioned, no invented value.
- **2:30–4:30** · The CTO estimates: what it receives (no prices), phases and days, risks; the code's checks.
- **4:30–6:00** · The code computes the margin: minimum, maximum, threshold.
- **6:00–9:00** · In the browser: daily cost, "Ask the CTO for an estimate", margin table, warning in sending.
- **9:00–10:00** · What is left.

## Full script

The baseline describes the path from lead to offer in three moves: the CMO qualifies, the CTO estimates, the CFO checks
the margin. We have the first. Today the other two arrive.

First of all, a number no model can invent: how much a working day costs us. The owner declares it, together with the
margin threshold below which they want a warning. Every change is a new version, with the reason. Without this number
the margin is not computed, and the page says so.

Then the CTO. From the deal card we ask it for an estimate. It receives the title, the need and context from the lead
qualification, and the offer items, but without prices: we don't want the estimate to bend to the price. It answers
with the solution in brief, phases with minimum and maximum days, dependencies, risks and assumptions. If it writes
amounts, out-of-range days or says it did something, the code flags it.

The code computes the margin, not a model: days times daily cost, minimum and maximum, compared with each version's
total. Below the threshold a warning appears, also when preparing to send. But it blocks nothing: the owner decides.

Let's see it in the browser. The daily cost, the deal, "Ask the CTO for an estimate", the estimate, and the margin table
per version.
