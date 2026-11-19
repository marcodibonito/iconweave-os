# Episode 34 — The sales agent

Planned length: about 10 minutes.

## Goal

By the end of the episode the CMO qualifies a real lead, at the owner's request, and prepares an email draft. It only
reads: it does not change the lead's status, does not write to the customer, decides nothing. The lead's personal data
goes only to a local or European model, unless the owner forces otherwise. The draft becomes an email only if the owner
takes it to the writing page: there they can correct it, and it leaves only with their consent.

## Optimized prompts

### Prompt 1 — CMO lead qualification and email draft

Origin: owner's request of 19/11/2026 ("Ok, let's go on", chose "Sales agent"). The baseline (sections 17 and 31,
Sprint 2) has the Sales Agent qualify a real lead read-only and prepare a draft. The detailed design was written by the
assistant. Run by an agent on the Opus 5.5 model.

```text
Add lead qualification by the CMO, at the owner's request, with an email draft. No real calls during development.

1. New CMO task, personal data (only local or European models, unless forced), structured response. Same road as
   reports: preflight, queue, model gate, spending cap, no second attempt.
2. Data prepared by the code, minimal: the lead fields needed to qualify it, the message excerpt if it came from the
   mailbox, and the checks done by the code (possible duplicates among customers and leads, deals already open).
   Never the full email address or the phone: the code chooses the recipient, not the model.
3. Response: fit, need, missing information as questions, next step from a closed list, risks and, only when the
   step is asking for information or proposing a call, a draft with subject and text. No prices, no terms, no
   rejection of the customer. Code checks for serious errors.
4. Lead card: "Ask the CMO" with a confirmation stating model, region, data and maximum cost; outcome as plain text
   with the warning; "Use the draft" opens email writing with subject and text prefilled and editable, following the
   existing consent road. The CMO never changes the lead's status.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · Sprint 2: the first agent working on a real customer. Read-only, with drafts.
- **1:00–3:00** · What goes out and what does not: minimal data, no email or phone, duplicates checked by the code.
- **3:00–4:30** · Why a local model: personal data, computed region, override only by the owner.
- **4:30–6:00** · The response: questions, next step, a draft only when it makes sense. What the code rejects.
- **6:00–9:00** · In the browser: "Ask the CMO" from the lead card, the confirmation, the outcome, "Use the draft",
  the consent.
- **9:00–10:00** · What is left: CTO estimates, CFO margin, versioned offer.

## Full script

Until now the agents have looked at numbers: counts, statuses, sums. Today the CMO works on a real person, a lead that
came from the mailbox or was entered by hand. The baseline is clear: in Sprint 2 the sales agent qualifies a lead
read-only and prepares a draft. Nothing more.

The code prepares the data and sends as little as possible. The name, the company, the source, the notes and, if the
lead came from the mailbox, the message excerpt. Not the full email address, not the phone: who to write to is chosen
by the code, not by the model. Duplicates are searched by the code, among customers and leads, and only the result
reaches the model.

This is personal data, so the task's class only allows a model on our Mac or in the European Union. The local LM
Studio model is perfect. An American model can be used only with an owner override, justified and time-limited.

What does the CMO answer? Whether the lead fits, what the need is, what is missing, as questions, and the next step,
chosen from a closed list. Only if the step is asking for information or proposing a call does it also write a draft.
Never prices, never terms, never a rejection of the customer: that is L3 and stays with the owner. And if the model
writes that it already sent something, the code flags it as a serious error.

Let's see it in the browser. On the lead card there is "Ask the CMO". The confirmation says which model, where it
processes the data, what goes out and how much it can cost. The outcome arrives as plain text, with the warning that a
model wrote it. "Use the draft" opens the writing page with subject and text already filled in: the owner corrects it,
prepares it, and the email leaves only after consent. The owner changes the lead's status, not the CMO.

What is left? The rest of the baseline flow: the CTO's estimate, the CFO's margin and the versioned offer.
