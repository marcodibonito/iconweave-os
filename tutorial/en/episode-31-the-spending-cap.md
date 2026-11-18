# Episode 31 — The spending cap

Planned length: about 10 minutes.

## Goal

By the end of the episode no model call starts without a spending cap decided by the owner. The owner sets the cap in
euros: per month, per day and per single call. For prices in dollars, the owner declares the exchange rate to use.
Before every call the system reserves the highest possible cost: if it exceeds what is left, the call does not start.
When the call is over, the reservation becomes the real estimated cost. At 50%, 80% and 100% of the month a Telegram
alert arrives. Agents can never raise a cap.

## Optimized prompts

### Prompt 1 — Spending cap: rules, reservation, alerts and page

Origin: owner's request of 18/11/2026 ("Let's go on", after the CEO's briefing; the spending cap was the recommended
step). Values proposed by the D06 card (`docs/schede-decisione-D03-D06.md`, option B: models for agents 120 €/month,
8 € per day, 2 € per job). The detailed design was written by the assistant. Run by an agent on the Opus 5.5 model.

```text
Add the spending cap for model calls (D06). No real calls during development.

1. A versioned, append-only cap decided by the owner with a reason: euros per month, per day and per call, alert
   thresholds, declared dollar→euro rate. Without a cap no call starts; the page proposes the D06 values but does not
   activate them on its own. Agents never change the cap.
2. Before every call, in the model gate: highest cost from the entry's prices, with input tokens estimated on the high
   side and the maximum output tokens, converted to euros. Reservation under a per-company lock; beyond what is left
   for the month or the day, or beyond the per-call cap, the call is denied with a clear code and the fallback may be
   tried. When the call ends the reservation becomes the estimated cost; a call that never closes stays reserved.
3. Month and day in the Europe/Rome time zone. Telegram alerts at 50%, 80% and 100% of the month, once per threshold,
   with a fixed text and only numbers.
4. API and a "Spending" page under Models: spent, reserved and remaining, versions with reasons, change with
   confirmation. A Home row above 80% or when spending is blocked. The check before a report says whether what is
   left is enough.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · Agents now spend: before letting them act alone a cap is needed. The D06 card.
- **1:00–3:00** · The versioned cap: month, day, call, declared rate, reason. Without a cap nothing starts.
- **3:00–5:30** · The reservation: highest cost estimated on the high side, per-company lock, spent plus reserved,
  whoever exceeds what is left does not start. Two calls at once: one passes.
- **5:30–6:30** · The awkward cases: uncertain outcome, a call that never closes, a subscription with no output cap.
- **6:30–9:00** · In the browser: the Spending page with bars and thresholds, the form with proposed values, the
  history, the blocked report with its link.
- **9:00–10:00** · Telegram alerts and what is left: the owner decides the numbers.

## Full script

For two episodes agents have been really calling a model, and every call may cost money. As long as the owner presses
a button, that's fine. But before the briefing starts on its own every morning, a cap is needed. The D06 decision card
said it plainly: no autonomous spending until the spending control is written and tested.

The cap has three numbers in euros: per month, per day and per single call. Plus alert thresholds and an exchange
rate, because many prices are in dollars. The owner declares the rate: no proposed value, no automatic update from the
internet. Every change is a new version, with reason and author, and it is never deleted. And one simple rule: without
a cap no call starts. The page proposes the card's values, 120 euros a month, 8 a day, 2 per call, but marks them as
"proposed, not approved": only the owner activates them.

The heart of it is the reservation. Before calling the model, the gate computes the highest possible cost. We do not
know how many tokens the input will use, so we count bytes as if they were tokens, which is always more, and add a
margin. For output we take the maximum the task can ask for. Then, under a per-company lock, we add up what was spent
this month and today, plus what is already reserved by calls in progress. If the new call does not fit, it does not
start: a row stays in the log with the reason and, if there is one, the fallback model is tried. Two parallel calls
that together would exceed what is left? Only one passes, a test checks it.

When the call ends, the reservation becomes the real estimated cost. And the awkward cases? If the outcome is uncertain
and we have no tokens, the whole reservation is charged. If a call never closes, it stays reserved. Always the most
cautious choice. For the ChatGPT subscription, which has no cap on output tokens, a price other than zero would mean an
unlimited cost: the call is denied.

Let's see it in the browser. The Spending page shows the month and the day with a bar, the 50 and 80 percent
thresholds, how much is spent, how much is reserved and how much is left. Below, the version history with reasons. The
form says whether you are raising or lowering the cap and asks for confirmation. And if a report cannot start because
the day is at the cap, the reports page explains it and links to the spending page.

At 50, 80 and 100 percent of the month a Telegram alert arrives, with only numbers and the link. What is left? The
owner has to set the first cap. Then, with the cap in place, we can think about starting the briefing on its own every
morning.
