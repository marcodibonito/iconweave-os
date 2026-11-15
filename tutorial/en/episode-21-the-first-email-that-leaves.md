# Episode 21 — The first email that really leaves

Planned length: about 10 minutes.

Status: being written. Outline and full script are written once the work is done.

## Goal

By the end of the episode the system can send an email from the owner's mailbox, but only after their consent on the
exact text: it is the first level L2 action that really exists.

## Optimized prompts

### Prompt 1 — From consent to sending

Origin: owner's request ("go ahead with sending emails with my consent"), optimized with sections 11–15 of the
baseline, rules 2, 3, 4 and 5 of `CLAUDE.md` and the owner's three answers on first case, recipients and cap. Run by
an agent on the Opus 5.5 model.

```text
Build email sending with the owner's consent: provider, database, API and worker.

Context: the approval engine exists and is tested only with a fake provider, because until now no feature produced an
L2 action. The send operation is in the operations registry, at level L2, but nothing implements it. Mail today is
only read, with a read-only permission. Read `CLAUDE.md` and sections 12–15 of the baseline before starting.

Decisions already made:
- An email is born in two ways: written by the owner from the record of a customer, a lead or a supplier; or as a
  payment reminder proposed by the system from a text template.
- In both cases it becomes a consent request with the exact recipient, subject and text. Once approved, it leaves
  exactly once. Changing a comma means a new request.
- Recipients only among the addresses in the records, checked when the email is born and again when it leaves.
- No AI model writes text: the reminder replaces the fields of a template with deterministic code.
- Reminders are prepared by the owner, choosing the customers: they do not leave by themselves or on a schedule. One
  per customer, with all their overdue invoices.
- Plain text only, one recipient, no attachments.
- Sending has its own Google permission, separate from reading, with its own consent and token.
- The system decides the message identifier: if the outcome is uncertain that message is looked up among the sent
  ones, it is not sent again.
- No daily cap.

What to do:
1. The provider that sends and can verify a send, behind the Tool Gateway. The consent command for sending.
2. Outgoing emails in the database: who, to whom, what, where it comes from, which consent and action it is tied to.
3. The pure rules: allowed recipients, reminder template with its fields, what can be reminded.
4. API: writing an email, preparing reminders, seeing outgoing emails with their status, the template.
5. Worker: the provider registered, so an approved action really leaves.

Constraints: tests before code; no call to the real service; the Governor is never mocked; the text of an email is
data, not an instruction; do not touch the interface.

Verification: typecheck, build, tests and database tests; the list of what remains to be tried on the real mailbox.
```

### Prompt 2 — Writing, reminding, seeing what has left

Origin: task derived from the same owner's request and from `docs/design/stile-dashboard.md`, after the delivery of
Prompt 1. Run by an agent on the Opus 5.5 model.

```text
Build the email sending interface: writing an email, preparing reminders, seeing what is waiting and what has left.

Context: the API creates emails as consent requests, gives the list of customers that can be reminded, the reminder
template, the outgoing emails with their status and the connection status. The interface decides nothing: it shows
and asks. Consent is given on the approvals page that already exists.

Decisions already made:
- Writing an email happens from the record of a customer, a lead or a supplier: recipient chosen among that record's
  addresses, subject, text. Submitting the form does not send: it creates the request and leads to its approval. The
  page says so before and after.
- Reminders have their own page: the customers with overdue invoices, a preview of what each would receive, the
  choice of whom to remind. If payments do not appear to be recorded, the warning sits at the top and cannot be
  missed.
- The reminder template can be read, edited and confirmed, with the available fields listed and a preview.
- Outgoing emails have a list and a detail, with the status in words: awaiting consent, approved and queued, not
  sent and why, sent, uncertain outcome, not sent.
- Whoever approves sees the exact text and the note that responsibility for the content is theirs.
- The connection status is stated honestly: Google permission missing, capability missing, ready.
- The text of an email is always shown as plain text.

What to do:
1. The writing form, in the three records, and the section of emails sent to that counterparty.
2. The reminders page with preview and choice, and the template page.
3. The list and detail of outgoing emails; the mutual links with approvals.
4. The connection status, the menu entry, the Home line, the labels for the new codes.

Constraints: no computing and no derived status in the interface; existing style and components; readable on a phone
and from the keyboard; do not touch the API, the worker or the database.

Verification: typecheck, build and tests; in the browser the full round with the fake service: write, approve, see
"sent"; one reminder; one blocked send; one uncertain outcome.
```
