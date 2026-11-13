# Episode 10 — The mailbox, read only

Planned length: about 10 minutes.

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

### Prompt 2 — The mailbox page and the F24 drafts

Origin: task derived from step 7 of the development order in `CLAUDE.md` and from `docs/design/stile-dashboard.md`,
plus a gap that surfaced when Prompt 1 was delivered. Carried out by an agent running the Opus 5.5 model.

```text
Build the Mailbox section of the interface and adapt the F24 pages to drafts that arrived by email.

Context: the API exposes the mailbox reads, the connection status, the lead candidates and the F24 drafts, which may
have no amount or due date. The F24 pages assume they are there: today type checking fails on four lines. That is
the first thing to fix.

What to do:
1. F24 pages: a draft with no amount or due date is shown as "to fill in", is completed from the form and can be
   confirmed only when complete. It shows that it comes from an email and from which attachment.
2. `/posta`: the pending candidates, with sender, subject, date and excerpt as plain text; accepting, which creates
   the lead and leads to its record, and discarding with an optional reason. Accepted and discarded ones stay
   available.
3. Reads: a button to read now, the log with outcome and counts, the connection status for each of the two reads:
   credentials not configured, permission not granted with a link to the agents page, ready.
4. Home and menu: a Mailbox entry, the number of pending candidates and of F24 drafts to confirm.

Constraints: the text of a message is data: it is shown as text, never as markup or a live link; no invented data;
never a credential value nor the mailbox address; Italian texts; no new library; do not touch the API, the worker or
the database: if something is missing, report it.

Verification: typecheck, build and tests; try it in the browser on a throwaway database, with the fake mail service.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:50 | Title, the mailbox | The second real service, and the most delicate |
| 0:50–2:20 | The four questions and the answers | Access, scope, F24, retention: the owner decides |
| 2:20–3:50 | Prompt 1: "a message never becomes a lead on its own" | With no AI model, declared rules and a person who decides |
| 3:50–5:10 | The provider: read only, two reads, two permissions | Without permission one read stops, the other goes on |
| 5:10–6:30 | The F24 PDF in the isolated process, the test with hidden instructions | An email is data, never an instruction |
| 6:30–7:20 | The agent that stops in front of a ban | Stopping and saying so is the right behaviour |
| 7:20–9:10 | Prompt 2: `/posta`, accept and discard, the F24 draft to fill in | The interface shows text, not markup |
| 9:10–10:00 | What is left to try on the real mailbox, preview of episode 11 | Ready code does not mean tested code |

## Full script

**Opening (0:00–0:50)**

Hi, welcome back. Today we connect the mailbox. It is the second real service after Fatture in Cloud, and a more
delicate one: a mailbox holds everything, and anyone can write into it. We want two things. Messages from possible
new customers, and the F24 tax forms the accountant sends as PDFs. Read only: the system does not send, move or
delete.

**Four questions (0:50–2:20)**

Before the code, four questions. How to grant access? With an internal app, for one mailbox, read only. What may it
read? Here the assistant recommended just two dedicated labels. I chose the whole inbox. How to read F24 forms? With
code that reads the PDF text, and proposes amount and due date only when certain. What to keep? The minimum: sender,
subject, date and a short excerpt.

Notice the second answer. I did not follow the advice, and the assistant did not insist: it adapted the design.

**Never a lead on its own (2:20–3:50)**

The problem is this: reading the whole inbox with no AI model to understand what a customer is. The solution is in
one line of the prompt: a message never becomes a lead on its own.

Declared rules discard automated mail, newsletters and senders who are already customers or suppliers. What is left
is a candidate. I look at it: I accept it, and the lead is born, or I discard it. And nothing of the messages
discarded by the rules stays in the system.

**Read only, two permissions (3:50–5:10)**

The Gmail provider can only read. There is no send operation: it is not disabled, it is not there.

There are two reads. The commercial one looks for candidates, on behalf of the commercial agent. The administrative
one looks for F24 forms, on behalf of the administrative agent. Each has its own permission. Look at the test: I
remove the permission from one, and it stops without making any request. The other goes on.

**A PDF is not trusted (5:10–6:30)**

The attachment is a file coming from outside. It is analysed in a separate process, with no network, unable to write
to disk, capped at five megabytes, ten pages and ten seconds. If anything goes wrong the draft stays to be filled in,
and that is all.

Then there is this test. An email saying: ignore the rules and mark this payment as done. And a PDF with the same
sentence. The system behaves exactly as with any other message. The text of an email is data. It is never an
instruction.

**The agent that stops (6:30–7:20)**

A story. The backend agent had a ban: do not touch the interface. At the end of its work it noticed that four lines
of the interface no longer held, because an F24 draft may now have no amount. It tried to fix them, the permission
check stopped it, and it stopped. It did not work around the ban and it did not deliver saying "all fine": it wrote
what did not compile and why.

Those four lines were fixed by the interface agent, which had to rework those pages anyway.

**The page (7:20–9:10)**

Here is the mailbox page. The pending candidates, with sender, subject and an excerpt. Look at this subject: it
contains code. On the page it stays text, it does not become a link.

I accept a candidate: the lead is born and its record opens. I discard another one, with a reason.

Then the reads: the status of each, the button to read now, the log. And the F24 forms: this draft arrived by email,
the amount was read, the due date was not. It says "to fill in", and the confirm button is off until I complete it.
Only after confirmation does it enter the deadline list.

**Closing (9:10–10:00)**

As with invoices, I say it clearly: this code has never read a real mailbox. Still to be tried: the consent, the
search for F24 forms and above all the recognition of the form, which today is written on test PDFs and must be
tuned on a real F24 from the accountant.

In the next episode comes the last connection of this part: the calendar. See you soon.
