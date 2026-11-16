# Episode 21 — The first email that really leaves

Planned length: about 10 minutes.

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

### Prompt 3 — What Gmail really does

Origin: first real email sent by the owner on 16/11/2026 and the headers of the received message pasted by them;
fixes proposed in review and requested by the owner ("Yes, make the two fixes and note the outcome"). Run by an agent
on the Opus 5.5 model.

```text
Adapt the check of a send to what Gmail really does, and record the real message identifier in the ledger.

Context: the first real email left and arrived correctly. The headers of the received message show, however, that
Gmail replaces the message identifier we chose with its own, and keeps the original in no header. It does keep our
marker. Two consequences: searching sent mail by identifier will never find anything, and the action result today
records as the message identifier the one we asked for, not the one the message really has.

What to do:
1. The action result records the identifier Gmail assigned, when known, and calls the one we asked for by its name.
   No data that looks like one thing and is another.
2. The check searches by marker among recent mail sent to that recipient. The search by identifier stays only if it
   is cheap and does not slow things down, otherwise it goes.
3. Rows already written in the ledger are not touched: whoever reads them must be able to tell them from new ones.
4. The fake service in the tests behaves like real Gmail: it replaces the identifier and keeps the marker.

Constraints: tests before code; no call to the real service; a message not found stays "inconclusive", never "not
sent".

Verification: typecheck, build, tests and database tests.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:50 | The approvals page, empty for days | An engine with nothing to approve |
| 0:50–2:20 | The three questions, two answers against advice | Deciding belongs to the owner, even when they pick the risk |
| 2:20–3:50 | Prompt 1: two origins, one gate | Written by me or proposed by the system, it goes through the same point |
| 3:50–5:20 | Never twice: the message identifier, the search among sent mail | A message not found is not a message not sent |
| 5:20–6:30 | Reminders do not leave by themselves | My data today would lie to forty customers |
| 6:30–8:20 | Prompt 2: I write, I approve, it leaves; the button that does not say "Send" | The words of the interface are part of safety |
| 8:20–9:20 | A blocked send, an uncertain outcome cleared up | Hard cases are looked at before they happen |
| 9:20–10:00 | What is not tested: real Gmail | Five written assumptions, to verify |

## Full script

**Opening (0:00–0:50)**

Hi, welcome back. This is the approvals page. It has been empty since episode thirteen. The engine is there, with its
tests: but no feature of the system has ever asked for my consent for something real. Today that changes: the system
learns to send an email. And a sent email cannot be taken back.

**Three questions (0:50–2:20)**

Three decisions, as always. Where does an email come from? The assistant recommended one case only, the one written
by me. I chose both: the emails I write and the payment reminders proposed by the system. Who can it write to? Only
addresses I have in my records: here I followed the advice. A daily cap? It recommended twenty. I chose none.

Two choices out of three go against the advice, and they are written that way in the decision log. That is not a flaw
in the method: it is the method. The assistant says what is at risk, I decide.

**One gate (2:20–3:50)**

In the prompt the sentence that holds everything is this: an email is born in two ways, and in both it becomes a
consent request with the exact recipient, subject and text.

There are not two ways to send. There is one, and it goes through my yes. If I change a comma after approving, it is
not the same email: it is a new request. And the recipient is checked twice: when the email is born and when it is
about to leave.

**Never twice (3:50–5:20)**

The scary case is this: the system sends, and Gmail's answer gets lost. Did the email leave or not?

The wrong answer is to retry. The right one: the system itself decides, beforehand, the message identifier. If the
outcome is uncertain, it goes looking for that message among the sent ones. If it finds it, it left. If it does not
find it, look closely: it does not conclude "it did not leave". It concludes "I don't know", and leaves the closing
to me. Because a message the search does not find may simply be late.

**Reminders do not leave by themselves (5:20–6:30)**

I had asked for automatic reminders. The assistant pointed out something about my data: I have not recorded payments
yet. For the system, nobody has ever paid me. An automatic reminder would have written to forty customers, including
those in good standing.

So I prepare the reminders myself, choosing customers from a list. No box ticked on opening. And when payments do
not appear to be recorded, there is a warning at the top that cannot be missed, and the "select all" command
disappears.

No model writes the text: it is a template, in the old sense. I fill it in once, I confirm it, and the code puts in
the name, invoices and amounts.

**I write, I approve, it leaves (6:30–8:20)**

I open a customer's record. "Write an email". I do not type the recipient: I pick it among that customer's
addresses. I write.

Look at the button: it does not say "Send". It says "Prepare for consent". And above it is written that the email
does not leave now. It looks like a detail. It is safety: a button that says one thing and does another is the
fastest way to send the wrong email.

I land on the request: the exact text, and a note. The system does not assess the content; what I approve leaves
with these words from my mailbox. I approve. A few seconds: "Sent".

**The hard cases (8:20–9:20)**

Two tests made on purpose. I change the customer's address after writing: the approved email does not leave, and
the detail says why. The consent was not wasted.

Then I make the fake service lose the answer: "uncertain outcome". From the ledger I ask for the check: it finds
the message among the sent ones, and the status becomes "Sent". In the fake service there is one message only.

**Closing (9:20–10:00)**

All of this ran against a fake Gmail. On the real one five written assumptions remain: the first is that Gmail keeps
the identifier we give it. There is a fallback, but it has to be tried.

To switch it on I have to do five things myself: the send permission at Google, a command in my terminal, restart
the worker, grant the permission to the two agents, confirm the template. The assistant can do none of these. And
that is how it should be. See you next time.
