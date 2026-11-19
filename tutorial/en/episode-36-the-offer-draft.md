# Episode 36 — The offer draft

Planned length: about 10 minutes.

## Goal

By the end of the episode the owner has a service price list with their own prices, and the CMO prepares the draft of
an offer for a deal: subject, text and items chosen only from the price list, with the amounts copied exactly. The CMO
does not invent prices, gives no discounts and computes no totals: the code computes totals. The draft becomes a new
offer version only with a click by the owner, who can correct it first. Sending to the customer stays out.

## Optimized prompts

### Prompt 1 — Price list, offer content and the CMO's draft

Origin: owner's request of 19/11/2026 ("Ok, let's go on", chose "Offer draft"). The baseline (section 17, UC 01, and
section 31, Sprint 3: "quote skill", milestone "first approvable proposal") has the CMO prepare the versioned offer.
The price list is the assistant's proposal: without it, prices would be chosen by a model, against rule 1. The
detailed design was written by the assistant. Run by an agent on the Opus 5.5 model.

```text
Add the service price list, offer content and the CMO's offer draft. No real calls.

1. Service price list managed by hand by the owner: code, description, amount, currency, unit, active. No deletion; an
   item already used in an offer does not change amount, it is deactivated and a new one is created.
2. Offer content: each version has subject, text and items (from the price list or written by hand, with quantity and
   unit amount); the code computes the total, which is the version's amount. A sent version cannot be changed.
3. CMO draft on a deal, requested by hand: same road as reports (preflight, queue, model gate, spending cap, no second
   attempt). Minimal data: deal title and stage, estimated value, the lead's completed qualification if any, the active
   price list; never email or phone. Response: subject, text, items only with price-list codes and quantities, open
   questions, assumptions. The code rejects unknown codes, amounts or numbers not in the data, discounts, totals and
   claimed actions.
4. Deal card: "Ask the CMO for a draft" with the confirmation (model, region, data, maximum cost); draft as plain text
   with the warning; "Create the version from the draft" opens the form prefilled and editable, with amounts taken
   from the price list by the code; only the owner's click saves.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · From lead to offer: qualification exists, now the offer.
- **1:00–2:30** · Why a price list: the owner decides prices, not a model.
- **2:30–4:00** · The offer takes shape: subject, text, items; the code computes the total; sent means frozen.
- **4:00–6:00** · The CMO prepares the draft: what it receives, what it answers, what the code rejects.
- **6:00–9:00** · In the browser: price list, "Ask the CMO for a draft", the confirmation, the draft, the version
  created by hand.
- **9:00–10:00** · What is left: CTO estimate, CFO margin, sending with consent.

## Full script

In the last episode the CMO learned to qualify a lead. The next step, in the baseline, is the offer. But until today an
offer, in our system, was only an amount and a date: no text, no items.

Before asking a model for an offer you need one thing: prices. It cannot choose them. Rule 1 says no model decides, and
a price is a decision. That is why the service price list is born: code, description, amount. The owner writes it. And
an item already used in an offer does not change price behind your back: it is deactivated and a new one is created.

Then the offer takes shape. Each version has a subject, a text and its items, from the price list or written by hand.
The code computes the total, to the cent. A sent version is never touched again: if something changes, it is a new
version.

Now the CMO. From the deal card you ask it for a draft. It receives the title, the stage, the estimated value, the lead
qualification if there is one, and the price list. No email, no phone. It answers with subject, text, items chosen by
code and the questions still open. It does not write amounts: the code adds them, from the price list. If the model
invents a code, writes a number that was not there, proposes a discount or says it already sent the offer, the code
flags it.

Let's see it in the browser. The price list, the deal, "Ask the CMO for a draft". The confirmation states model, region,
data and maximum cost. The draft arrives as plain text with the warning. "Create the version" opens the form already
filled in: you correct it, save it, and only then does the new offer version exist.

What is left? The CTO's estimate, the CFO's margin check and sending to the customer with consent.
