# Episode 35 — Mail triage

Planned length: about 10 minutes.

## Goal

By the end of the episode the CMO proposes a label for each candidate read from the mailbox: quote request, technical
support, administration, job application, spam or other, with the reason and how confident it is. It is only a
proposal: accepting the candidate as a lead or discarding it stays a click by the owner, and the CMO changes nothing.
The data is personal, so it goes only to a local or European model, unless forced.

## Optimized prompts

### Prompt 1 — CMO label proposal for mailbox candidates

Origin: owner's request of 19/11/2026 ("Ok, let's go on", chose "Mail triage"). The baseline (sections 17 and 22) has
the sales agent triage incoming mail read-only; the `cmo.mail_triage` task and the comparison case labels already
exist. The detailed design was written by the assistant. Run by an agent on the Opus 5.5 model.

```text
Add triage of mailbox candidates by the CMO. No real calls during development.

1. The CMO task already planned (mail triage), personal data, structured response. Same road as lead qualification:
   one report per candidate, preflight, queue, model gate, spending cap, no second attempt.
2. Minimal data prepared by the code: subject, excerpt, date, sender domain with whether it is a generic mailbox, and
   the code's checks (sender already among customers or leads, by domain, as counts only). Never the full address.
3. Response: a label from a closed list (the same as the model comparison), confidence, short reason and a suggested
   action from a closed list (accept as lead, discard, look by hand). Code checks for serious errors.
4. Mail page: "Triage with the CMO" for one candidate and for all pending ones without a label (with a cap), with a
   confirmation stating model, region, how many candidates, data and maximum cost. Label and reason next to each
   candidate as plain text with the warning, filter by label. Accepting and discarding stay clicks by the owner; the
   CMO never changes the candidate's status.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · The mailbox brings candidates: offers, suppliers, spam. Today the owner sorts them one by one.
- **1:00–3:00** · What goes out: subject, excerpt, domain. What does not: the full address.
- **3:00–4:30** · The response: label from a closed list, confidence, reason, suggested action. The code's checks.
- **4:30–5:30** · One by one or all together, with a cap; confirmation with the maximum cost.
- **5:30–9:00** · In the browser: "Triage with the CMO", labels next to candidates, the filter, accept and discard.
- **9:00–10:00** · What is left.

## Full script

Reading the mailbox finds possible leads: messages from senders who are not already customers, suppliers or contacts.
But among them there are real quote requests, job applications, invoices from someone we don't know and a lot of spam.
Today the owner opens them one by one. From today the CMO reads them first and proposes a label.

The code prepares the data and sends as little as possible: the subject, the excerpt already saved, the date and the
sender's domain, with whether it is a generic mailbox like Gmail. Not the full address. If the domain is already among
customers or leads, only the count reaches the model. This is personal data: only a local or European model, like the
LM Studio one on our Mac.

The CMO answers with a label from a closed list, the same six as the model comparison, how confident it is, a short
reason and a suggested action: accept as lead, discard, or look by hand. If it writes that it already did something,
or if the label is not on the list, the code flags it as an error.

You can triage one candidate at a time or all pending ones, with a cap. The confirmation says which model, where it
processes the data, how many candidates go out and how much it can cost at most.

Let's see it in the browser. Next to each candidate the proposed label appears, with the reason and the warning that a
model wrote it. You can filter by label, so spam is reviewed in one go. But accepting a lead or discarding it stays a
click by the owner: the CMO proposes, it does not decide.

What is left? Letting triage start on its own after each mailbox read, once we trust the numbers.
