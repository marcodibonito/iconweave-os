# Episode 50 — The initiative journal

Expected length: about 10 minutes.

## Goal

By the end of the episode an initiative in progress has its journal: progress notes, findings with their source and
degree of certainty, and expenses recorded as they happen. The code adds up the expenses and compares them with the
authorised maximum cost. The journal is append-only: a wrong expense is reversed with a linked entry, never deleted.
When closing, the final report starts from the journal total, and if the declared cost is different the page says so.

## Optimised prompts

### Prompt 1 — Initiative journal with expenses

Source: owner request of 22/11/2026 («Ok, facciamo il diario dell'iniziativa»), after the question about what to do
with an initiative in progress.
References:
- baseline, section 16: an initiative has a maximum cost and consumption limits; a failed review leads to rework within
  the remaining budget;
- baseline, section 19: experiments run with reserved costs, a deadline and a stop rule; the final report compares
  costs and the ceiling;
- rule 1 and the Accounting area constraints: totals are computed by code; a reversal is a linked entry, never a
  deletion.

Rules 1, 10 and 11 apply. The detailed design was written by the assistant. Run by an agent using the Opus 5.5 model.

```text
Add the initiative journal. No model, no real calls.

1. A journal entry is one of these kinds:
   - progress note;
   - finding, with source and degree of certainty (fact, inference, hypothesis);
   - expense already incurred, with amount in euros, date and description;
   - reversal of an expense, linked to it, with the same amount and a reason.
   Entries can be written only while the initiative is authorised, in progress, blocked or under review. The journal
   is append-only: no edits, no deletions. Each expense can be reversed at most once. The database enforces all these
   rules.
2. The code computes the total spent (expenses minus reversals), what remains of the maximum cost and whether the
   maximum cost has been exceeded. Computed on read, never stored, in exact cents. An expense that exceeds the maximum
   cost is still recorded, because it has already happened, but the page flags it and recalls the stop rule.
3. When closing, the actual cost in the final report is proposed from the journal total. The owner can declare a
   different one: in that case the page shows the difference, without blocking.
4. Interface: «Journal» section on the initiative page, with total spent, remainder and an entry form whose fields
   change with the kind. Paginated list of entries, as plain text. Reversal with a reason and a confirmation.

Check: typecheck, build, tests and PostgreSQL tests; test in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · The initiative is authorised: now where do I write what happens?
- **1:00–3:00** · Four kinds of entry: note, finding, expense, reversal.
- **3:00–5:00** · Append-only: no deletions, mistakes are reversed.
- **5:00–7:00** · Total spent, remainder and the maximum cost exceeded.
- **7:00–9:30** · In the browser: note, spend, reverse, close with the final report.
- **9:30–10:00** · The final report comes from the journal, not from memory.

## Full script

An authorised initiative has a maximum cost, a deadline and a stop rule. But while the work goes on you need somewhere
to write what happens, how much you spend and what you find. That is the journal.

Journal entries come in four kinds. The note tells the progress. The finding records what was found, with its source
and how certain it is: a fact, an inference or a hypothesis. The expense records a cost already incurred, with amount,
date and description. The reversal corrects a wrong expense.

The journal is append-only. No entry is edited or deleted. If an expense is wrong it is reversed, with the same amount
and a reason, and the history stays readable.

The code adds up the expenses, subtracts the reversals and compares the total with the maximum cost. An expense that
exceeds it is still recorded, because it has already happened, but the page says so clearly and recalls the stop rule.

When closing, the actual cost in the final report starts from the journal total. If the owner declares a different
one, the difference stays visible.

In the browser we write a note, record an expense, reverse it and close with the final report. The final report comes
from the journal, not from memory.
