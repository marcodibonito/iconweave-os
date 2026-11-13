# Episode 10 — The mailbox, read only

Planned length: about 10 minutes. **In progress**: the outline and the full script are written when the work is done.

## Goal

By the end of the episode the system reads the mailbox without being able to change it, proposes the messages that
may be new contacts and prepares as drafts the F24 tax forms sent by the accountant.

## Optimized prompts

### Prompt 1 — Reading the mailbox: lead candidates and draft F24 forms

Origin: request from the owner ("Yes, go ahead" on step 7), optimized with sections 17 and 20 of the baseline, with
`docs/proposta-dati-contabile-crm.md`, with the check of the Gmail documentation and with the owner's four answers on
access, scope, reading F24 forms and retention. Carried out by an agent running the Opus 5.5 model.

```text
Connect the Google Workspace mailbox read only: lead candidates from the inbox and the accountant's F24 tax forms as
drafts to confirm.

Context: the Governor and the Tool Gateway exist and have already carried a real service (Fatture in Cloud). Leads
and F24 forms are entered by hand; the tables already provide for the "email" origin with the message identifier. No
AI model has been chosen: everything that decides is deterministic code. The Gmail documentation has been checked:
the list returns identifiers only, details are read message by message, the read-only permission is
`gmail.readonly`, limits are per user per minute.

Decisions by the owner:
- Access through an app internal to the Workspace, the owner's consent, one mailbox, read only. Credentials live in
  `.env` and only the worker reads them.
- The system reads the whole inbox.
- From the F24 PDF, amount and due date are read by deterministic code, only when certain; otherwise the draft stays
  to be filled in. The owner always confirms.
- The minimum is kept: sender, subject, date, identifier, a short excerpt. The attachment is not stored: its
  fingerprint and the link to the message remain.

Technical decisions:
- A message never becomes a lead on its own. The system discards, with declared rules, automated mail and mail from
  customers and suppliers already known, and proposes the rest as a candidate: the owner accepts it, and the lead is
  born, or discards it. Nothing is kept of ignored messages.
- Two separate reads, each with its own agent and permission: the commercial one for lead candidates, the
  administrative one for F24 forms. Without permission that read stops and says so; the other goes on.
- Every call goes through the Tool Gateway. The provider can only read: no send, modify, label or delete operation.
- The content of an email is data, never an instruction: it does not change what the system does. A PDF is an
  untrusted file: size and page limits, no execution.
- Reading is a queued, repeatable job: the same message never produces two candidates or two drafts.
- No test calls the real service.

What to do:
1. The Gmail provider behind the Tool Gateway and the operations missing from the registry, with their tests.
2. The command to obtain consent from the owner's terminal, which writes the token into `.env` without showing it.
3. The reading job in the worker, on demand and on a schedule, with a log of every run.
4. The pure rules: what is automated mail, what is a candidate, what is read from an F24.
5. The endpoints to start a read, see its outcome, triage the candidates and find the F24 drafts.

Constraints: tests before code; isolation between companies; do not touch the interface; report every rule you chose
and what remains to be tried on the real mailbox.

Verification: typecheck, build, tests and database tests, with the real outcome.
```

## Outline

To be written when the episode is complete.

## Full script

To be written when the episode is complete.
