# Episode 46 — The CFO's commentary on the dashboard

Planned length: about 10 minutes.

## Goal

By the end of the episode the CFO reads the administration dashboard and comments on it: what is going well, what is
worrying, which signals to watch and which questions to ask. The numbers stay those of the dashboard, computed by the
code: the CFO does not recompute and decides nothing. The commentary is requested by hand, for the year being viewed.

## Optimized prompts

### Prompt 1 — CFO commentary on the dashboard numbers

Origin: owner's request of 21/11/2026 ("Ok, let's go on", chose "CFO commentary on the dashboard"). References: the
baseline (section 20, UC 04 "Administration and margins": invoiced, collected and estimated revenue stay distinct;
Sprint 4: "CFO AI with Fatture in Cloud read-only, outcomes, Finance section"), the `cfo.commentary` task already in the
model catalogue and never used, rules 1 and 11. The detailed design was written by the assistant. Run by an agent on the
Opus 5.5 model.

```text
Put the CFO task "Commentary on the dashboard numbers" to use. No real calls.

1. The task becomes a report with a structured response, confidential data (local or European models only, unless
   overridden), requested by hand for a year, not schedulable for now. Same road as the reports: preflight, queue,
   model gateway, spending cap, no second attempt.
2. The data are that year's dashboard blocks, as the code already composes them: trend, receivables, payables,
   expected cash, estimated VAT, concentration, recurring, incoming sales, commissions and signals, with their caveats.
   Never customer names: concentration only as shares and positions.
3. The response includes summary, status, observations per block with their severity, commentary on the active
   signals, questions for the owner and suggestions. The code's checks treat as serious errors any numbers that are
   not in the data and any actions claimed as done; they flag a commentary that calls an offer "revenue" or the
   expected cash a "bank balance".
4. On the dashboard the "CFO commentary" section with the request, the confirmation stating model, region, data and
   maximum cost, the year's latest commentary as plain text with the caveat and a warning if the numbers have changed.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · The dashboard shows the numbers; the CFO reads them for us.
- **1:00–3:00** · What it receives: the dashboard blocks, already computed, without names.
- **3:00–5:00** · What it answers and the checks: no invented numbers, no imaginary revenue.
- **5:00–7:00** · When the commentary is old: numbers change, the warning says so.
- **7:00–9:30** · In the browser: request the commentary from the dashboard and read it.
- **9:30–10:00** · The CFO comments; the owner decides.

## Full script

The administration dashboard has many numbers: trend, receivables, payables, cash, VAT, concentration, recurring,
sales and commissions. Reading them all every time takes time. Today we ask the CFO to do it for us.

The CFO receives the same blocks we see on screen, as the code computes them, with their caveats. It does not receive
customer names: of concentration it only knows the shares. And it recomputes nothing: it quotes the numbers it
receives.

It answers with a summary, a status, observations for each block, a commentary on the active signals, questions and
suggestions. The code checks the text: a number not in the data is a serious error, and so is claiming to have done
something. It also flags two typical confusions: calling an offer revenue, or the expected cash a bank balance.

Numbers change: an invoice arrives, an instalment is paid. That is why the commentary remembers which data it was
written on, and if today's dashboard is different the page says so.

In the browser we open the dashboard, request the commentary, read the confirmation with model, region and cost, and
then the commentary. The CFO observes and suggests; decisions stay with the owner.
