# Episode 57 — The reconciliation

Expected length: about 10 minutes.

## Goal

By the end of the episode every invoice instalment can be linked to the movement that paid it, at the bank or on PayPal.
The code proposes the matches, the owner confirms them. The page shows what does not add up: instalments paid in Fatture
in Cloud without a movement, movements without an invoice, instalments already paid at the bank but not yet in Fatture
in Cloud. The latter will be the writes to Fatture in Cloud of the next episode.

## Optimised prompts

### Prompt 1 — Matching instalments and movements

Origin: the owner's request of 23/11/2026 ("riconciliare fatture inviate con incassi e fatture ricevute con i pagamenti")
and report of 24/11/2026 ("ho caricato gli estratti ma non ha effettuato la riconciliazione delle fatture con i
pagamenti"). The owner chose to do it before expenses ("Prima la riconciliazione"). Decisions already taken: the code
proposes, the owner confirms; rules 1 and 11 apply. The assistant wrote the detailed design. An agent runs it with the
Opus 5.5 model.

```text
Link the instalments of issued and received invoices to bank and PayPal movements. No external service, no model, no
write to Fatture in Cloud.

1. Match:
   - a confirmed match ties one or more movements to one or more instalments, with the amount assigned to each pair;
   - consistent direction: issued invoices with incoming, received with outgoing, credit notes the other way round;
   - never beyond the movement's amount nor the instalment's;
   - movements in a confirmed internal transfer and removed or reversed instalments are excluded;
   - in another currency the original amount of the PayPal movement is compared;
   - no deletion: it is cancelled with a reason; a proposal is discarded with a reason.
2. Proposals computed by the code, never confirmed on their own:
   - same amount; one movement paying several instalments of the same counterparty;
   - score only for ordering: date close to the payment recorded in Fatture in Cloud or to the due date, counterparty
     name, invoice number in the description or reference (PayPal's "N. fattura pro-forma" too);
   - competing proposals marked as ambiguous.
3. Situation, computed on read:
   - per instalment: matched, partly matched, paid in Fatture in Cloud without a movement, paid at the bank but not in
     Fatture in Cloud, open;
   - per movement: matched, partly, internal transfer, without invoice.
4. Interface:
   - "Riconciliazione" page under Bank: summary, proposals with "Confirm" and "Discard", confirmed matches with
     "Cancel", lists of what does not add up;
   - manual match from the movement page, partial too;
   - links on the invoice page and on the movement page.

Check: typecheck, build, tests and PostgreSQL tests; browser check on a phone too. Report the real outcome.
```

## Outline

- **0:00–1:30** · The problem: Fatture in Cloud says "paid", but where is the movement?
- **1:30–3:30** · The match: instalments, movements, assigned amounts, direction, currency.
- **3:30–5:30** · The code's proposals and the score that only orders them.
- **5:30–7:30** · What does not add up: the four situations of instalments and movements.
- **7:30–9:30** · In the browser: confirm, discard, partial match, cancellation.
- **9:30–10:00** · Next episode: writing the payments found to Fatture in Cloud, with consent.

## Full script

In Fatture in Cloud almost every instalment is marked paid. But "paid" is a statement: the proof is the movement at the
bank or on PayPal. Today we link the two.

A match ties one or more movements to one or more instalments and says how much of each movement goes to each
instalment. So a transfer paying three invoices of the same client is a single match, and so is a payment in two parts.
The code checks direction, amounts and that an internal transfer never becomes a payment. Dollar expenses paid with
PayPal are compared with the original amount.

The code computes the proposals: same amount, then a score that only puts them in order, using the date, the
counterparty name and the invoice number in the description. No proposal becomes a match on its own: the owner confirms.

At the end the page says what does not add up: instalments paid in Fatture in Cloud without a movement, movements
without an invoice, and instalments already paid at the bank but still open in Fatture in Cloud. In the next episode the
latter will become writes to Fatture in Cloud, with the owner's consent.
