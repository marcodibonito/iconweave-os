# Episode 37 — The offer goes out

Planned length: about 10 minutes.

## Goal

By the end of the episode an offer version can be prepared for sending to the customer: an email with exact subject,
text and items, composed by the code, to an address already in the records. It leaves only after the owner's L2
consent on the exact version, once. While it waits for consent the version is frozen; when the email leaves it becomes
"sent". If consent is rejected or expires, the version goes back to draft. It is Sprint 3's commercial milestone: the
first approvable proposal.

## Optimized prompts

### Prompt 1 — Sending an offer version with the owner's consent

Origin: owner's request of 19/11/2026 ("Ok, let's go on", chose "Sending the offer"). The baseline (section 17, UC 01:
"Human L2 consent (dashboard and hash) → Gateway sends"; section 31, Sprint 3, commercial milestone) and rule 3. The
detailed design was written by the assistant. Run by an agent on the Opus 5.5 model.

```text
Add sending an offer version to the customer, with the owner's L2 consent. No real sending during development.

1. New outbound email origin, "offer", on behalf of the CMO, on the same consent road: recipient only among the
   deal's addresses already in the records, plain text, consent on the exact payload, a single departure, conditions
   reread before sending.
2. The code composes the text from the version: subject, text, list of items with quantities, amounts and total,
   validity; deterministic, no model-written text in this step.
3. Version states tied to the email: awaiting consent (content frozen), sent on successful departure, back to draft if
   consent is rejected, expired or revoked, or if sending is cancelled without effect; with an uncertain outcome it
   stays frozen until reconciliation concludes. A version changed after consent is a new action.
4. Deal card: "Prepare sending" with recipient choice and the exact email preview, then the link to the consent
   request; version and email state in words.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

### Prompt 2 — Items before the signature

Origin: owner's request of 19/11/2026 ("Yes, fix it here"). In the preview the item list and the total appeared after
the "Il team commerciale" signature, which is part of the version's text. Run by an agent on the Opus 5.5 model.

```text
In the offer email composed by the code, the item list, the total and the validity must come before the greetings and
the signature, not after.

1. If the version's text contains the placeholder {{voci}} (once, on its own line), the offer block goes there. More
   than one placeholder ⇒ the version cannot be sent, with the reason.
2. Without a placeholder, the block goes before the last paragraph when it is a short closing (greetings and
   signature); otherwise at the end, as today. Pure, deterministic rule, with tests.
3. The version form explains the placeholder; the CMO draft uses it before the greetings, and the placeholder does not
   count as an invented number.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · Sprint 3's milestone: a proposal ready for consent.
- **1:00–3:00** · The code composes the email: items, amounts, total, validity. No model in this step.
- **3:00–5:00** · Consent on the exact version: what the owner sees, what happens if something changes.
- **5:00–6:30** · The states: waiting, sent, back to draft, uncertain.
- **6:30–9:00** · In the browser: "Prepare sending", preview, approval, version sent.
- **9:00–10:00** · What is left: CTO estimate, CFO margin, attached document.

## Full script

We have reached Sprint 3's commercial milestone: a real proposal, ready for consent. The price list exists, the offer
has items and text, the CMO can prepare a draft. The last step is missing: sending it to the customer.

The code composes the email, not a model: the version's subject and text, then the list of items with quantities and
amounts, the total and the validity. Always the same, for the same version. The recipient is chosen only among the
addresses the deal already has in the records: the customer, its contacts, the lead.

Then consent. It is an L2 action: the owner sees it in the dashboard, with the exact text and its fingerprint, and
approves or rejects it. While it waits, the version is frozen: not a comma changes. If something must change, a new
version is made, and it asks for new consent.

The states follow the email. Left: the version is sent. Consent rejected, expired or revoked: back to draft. Uncertain
outcome: it stays frozen until reconciliation brings proof. Never a second send just in case.

Let's see it in the browser. From the deal, "Prepare sending": I choose the recipient and see the exact preview. Then
the consent request, the approval, and the version becoming sent.

What is left? The CTO's estimate and the CFO's margin before sending, and a document to attach.
