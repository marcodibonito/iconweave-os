# Episode 39 — The CFO's opinion

Planned length: about 10 minutes.

## Goal

By the end of the episode the CFO gives an opinion on an offer, at the owner's request. It reads the margin computed by
the code, the CTO's estimate and the version's items, and points out what does not add up: a margin below the
threshold, weak assumptions, work not covered, a customer who pays late. The opinion is read-only: the numbers stay the
code's, and it approves and changes nothing. With it, the baseline's first use case is complete: the CMO qualifies, the
CTO estimates, the CFO checks the margin.

## Optimized prompts

### Prompt 1 — The CFO's opinion on the offer

Origin: owner's request of 20/11/2026 ("Ok, let's go on", chose "CFO comment"). The baseline (section 17, UC 01: "the
CFO checks direct costs, margin and assumptions") and rule 1. The detailed design was written by the assistant. Run by
an agent on the Opus 5.5 model.

```text
Add the CFO's opinion on a deal's offer, requested by hand by the owner. No real calls.

1. New CFO task on a deal, confidential data (only local or European models, unless forced), structured response,
   never schedulable. Same road as reports: preflight, queue, model gate, spending cap, no second attempt.
2. Data prepared by the code. The latest version's margin as the code computes it: totals, cost, margin, percentages,
   threshold and basis. The estimate in use: phases, days, risks, assumptions and confidence. The items with kind,
   quantity and amounts. For the customer, only counts and sums of what is overdue. Never names, emails, VAT numbers
   or the customer's free text. If the latest version's margin cannot be computed, the opinion does not start and the
   reason is shown.
3. Response: summary, assessment from a closed list (no remarks, remarks, serious remarks), remarks by topic,
   questions for the owner and suggestions. Code checks flag as serious errors any number not in the data (so no new
   prices or margins) and any action claimed as done.
4. On the deal card, below the margin, the "CFO's opinion" section: request with a confirmation (model, region, data,
   maximum cost), opinion as plain text with the warning and the checks. A non-blocking reminder in "Prepare sending".

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · The last piece of the first use case: CMO, CTO and now the CFO.
- **1:00–3:00** · The code does the numbers: the CFO receives the margin already computed and does not recompute it.
- **3:00–4:30** · What goes out: margin, estimate, items, the customer's overdue amounts as sums. No names.
- **4:30–6:00** · The response: assessment, remarks and questions. An invented number is a serious error.
- **6:00–9:00** · In the browser: "Ask the CFO", the confirmation, the opinion below the margin table, the reminder
  before sending.
- **9:00–10:00** · What is left: the offer as a PDF, VAT and discounts.

## Full script

The baseline's first use case has three agents: the CMO qualifies, the CTO estimates and the CFO checks the margin. We
already have the CMO and the CTO. Today it is the CFO's turn.

One premise matters more than anything: the CFO does not compute the margin. The code does, from the CTO's days times
the daily cost declared by the owner, on the work lines only. The CFO receives that result ready-made and reasons on
it: whether the margin holds, whether the estimate's assumptions are weak, whether there is work no item covers.

What goes out? The latest version's margin with all its numbers, the estimate in use, the items with kind and
amounts. About the customer, only how much they owe and since when, as sums and counts. No name, no email, no VAT
number. This is confidential data, so it goes to a local or European model. If the margin cannot be computed, for
example because the estimate is missing, the opinion does not start and the page says why.

The CFO answers with an assessment from a closed list: no remarks, remarks or serious remarks. Then the remarks by
topic, the questions for the owner and the suggestions. The code checks every number: if the answer contains a figure
that was not in the data, such as a new price or a different margin, it is a serious error. The same holds if the model
writes that it already did something.

In the browser, below the margin table, there is "Ask the CFO". The confirmation states model, region, data and maximum
cost. The opinion arrives as plain text, with the warning and the outcome of the checks. When preparing to send the
offer, a reminder recalls the latest opinion. It blocks nothing: the decision stays with the owner.

What is left? The offer as a PDF to attach to the email, and VAT and discounts on the items.
