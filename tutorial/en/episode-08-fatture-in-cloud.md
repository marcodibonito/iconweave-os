# Episode 8 — The first real connection: Fatture in Cloud

Planned length: about 10 minutes.

## Goal

By the end of the episode issued invoices, received invoices and payments arrive from Fatture in Cloud, read-only,
through the Tool Gateway, and unpaid installments show up by themselves in the deadline schedule.

## Optimized prompts

### Prompt 1 — Reading invoices and payments from Fatture in Cloud

Origin: task derived from step 5 of the development order in `CLAUDE.md`, from section 20 of the baseline and from
`docs/proposta-dati-contabile-crm.md`, after checking the service documentation and the owner's go-ahead. Run by an
agent on the Opus 5.5 model.

```text
Connect Fatture in Cloud read-only: import issued invoices, received invoices and payments.

Context: Governor and Tool Gateway exist and are tested with a simulated provider. The `invoices` and
`invoice_payments` tables are a copy of what lives in Fatture in Cloud. The service documentation was checked: every
invoice exposes its installments with id, amount, due date, status and payment date. Read `CLAUDE.md` and the table
design document before starting.

Decisions already made:
- Read-only: the system never writes to Fatture in Cloud.
- Every call goes through the Tool Gateway, on behalf of the finance agent, which must hold the permission granted
  by the owner. Without the permission the import stops and says so.
- The service key lives in `.env` and only the worker reads it. It never appears in logs or in the interface.
- The import is a queued job, repeatable: running it again creates no duplicates. A document already imported is
  updated; an installment gone from the service is marked as removed, not deleted.
- Amounts become exact decimals. No silent rounding.
- Unpaid installments generate collection or payment deadlines; a paid installment closes its deadline.
- No test calls the real service: a fake service answers as the documentation describes.
- The service usage limits are respected, with the waits it indicates.

What to do:
1. The provider for Fatture in Cloud, behind the Tool Gateway interface.
2. The job queue in the worker and the import job, startable by the owner and on a schedule.
3. Matching of customers and suppliers, updating of invoices and installments, generation of deadlines.
4. The log of every import: when, what it read, what it changed, any errors.
5. The routes to start an import, see its outcome and browse invoices and installments.

Constraints: tests before code; no real call in the tests; do not touch the interface.

Verification: typecheck, build, tests and database tests; report the real outcome and what remains to be tried on
the real account.
```

### Prompt 2 — Payment status is computed from the instalments

Origin: defect reported by the agent when delivering Prompt 1 and decided in review. Carried out by an agent running
the Opus 5.5 model.

```text
Fix how the payment status of invoices is computed: it must come from the instalments, not from the document total.

Context: the `invoice_balances` view compares the amount paid with the gross invoice total. With withholding tax or
split payment the customer pays less than the gross amount, by law: those invoices would stay "partial" forever,
even once settled. The instalments coming from Fatture in Cloud say instead how much is really to be collected or
paid.

Rule decided (valid instalments = not removed and not reversed):
- paid = sum of the paid instalments; open = sum of the unpaid instalments;
- "paid" if there is at least one paid instalment and nothing open;
- "partial" if there is at least one paid instalment and something is still open;
- "unpaid" in every other case;
- with no valid instalment the invoice is "unpaid" and the open amount is the document total;
- the view also exposes the amount due (sum of the valid instalments, or the total if there are none).

What to do:
1. A new migration that redefines the view. Do not change the migrations already written.
2. Regenerate the typed schema and adapt the API and contracts that read the view.
3. Tests, written first: settled invoice with withholding tax, settled split payment, two instalments with one
   paid, reversed instalment, removed instalment, invoice with no instalments, amounts with cents.

Constraints: deterministic code, exact amounts, no deletions. Credit notes stay out: do not offset them against
invoices, only report how they behave under the new rule.

Verification: typecheck, build, tests and database tests, with the real outcome.
```

### Prompt 3 — The invoices and imports page

Origin: task derived from step 5 of the development order in `CLAUDE.md` and from `docs/design/stile-dashboard.md`.
Carried out by an agent running the Opus 5.5 model.

```text
Build the Invoices section of the interface: today it shows "Coming soon", it must show what the import has read.

Context: the API exposes invoices, instalments, the computed balance, imports and the connection status. The
interface holds no domain logic: it asks the API and shows. Style and shared components already exist; the other
pages (deadlines, contracts) are the model to follow.

What to do:
1. `/fatture`: two views, issued and received, with search, a payment status filter and pagination. For each
   invoice: number, date, counterparty, total, amount due, open amount, status, next due date.
2. Invoice detail: document data, instalments with status and dates, balance, link to a contract or a subscription
   (the only change allowed), links to the generated deadlines and to the customer or supplier record.
3. Imports: an "Import now" button, the list of imports with outcome, counts and errors, the detail of one import.
   While an import is running the button is disabled and the status refreshes.
4. Connection status, stated honestly: key not configured, permission not granted (with a link to the agents page
   in Settings), ready. Never a value of the key, not even partially.
5. Home: the invoices card with real data, if there is any.

Constraints: no invented data; payment status always from the API, never recomputed; documents no longer present in
the service are flagged, not hidden; amounts shown as they arrive, with no rounding; Italian texts; no new library;
do not touch the API, the worker or the database: if something is missing, report it.

Verification: typecheck, build and tests; then try it in the browser with the API and the interface on free ports
and test data loaded into the development database only if you remove it at the end. Report the real outcome.
```

### Prompt 4 — From the deadline to the invoice

Origin: gaps reported by the agent when delivering Prompt 3 and decided in review. Carried out by an agent running
the Opus 5.5 model.

```text
Close three gaps that surfaced while building the invoices page.

Context: the rule is that every deadline leads to the record it comes from. Deadlines born from instalments have the
instalment as their origin, not the invoice, so the deadline list does not lead to the document.

What to do:
1. The deadlines API also returns, for those born from an instalment, the invoice identifier; the deadline list,
   the Home page and the calendar lead to the invoice detail. No schema change if one more read is enough.
2. In the title of these deadlines a credit note is called a credit note, not an invoice. This applies to new
   deadlines and to those regenerated by the import; do not rewrite the existing ones by hand.
3. The invoice search also finds by counterparty name, not only by number.

Constraints: tests before code; isolation between companies unchanged; no call to the real service.

Verification: typecheck, build, tests and database tests, with the real outcome.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:50 | Title, Invoices page with "Coming soon" | The first real service: read only |
| 0:50–2:10 | Prompt 1, the "decisions already made" | First read the documentation, then decide, then write |
| 2:10–3:40 | The provider and the Tool Gateway, the test with no permission | Without permission no request leaves |
| 3:40–5:00 | The queued job, two imports in a row | Repeatable: no duplicates, nothing is deleted |
| 5:00–6:30 | Prompt 2, the invoice with withholding tax | The defect found by the agent and the instalment rule |
| 6:30–8:10 | Prompt 3: `/fatture`, detail, imports, connection status | The interface shows, it does not compute |
| 8:10–9:10 | Prompt 4: from the deadline to the invoice | Whoever builds the page finds the gaps in the API |
| 9:10–10:00 | What is left to do on the real account, preview of episode 9 | Ready code does not mean tested code |

## Full script

**Opening (0:00–0:50)**

Hi, welcome back. Until today we entered all the data by hand. In this episode the system connects to a real service
for the first time: Fatture in Cloud, where issued and received invoices live. Read only: the system looks, it does
not write. And it is the first real test for the Governor and the Tool Gateway from the last episode.

**Decisions first (0:50–2:10)**

Look at how the first prompt is built. Before writing it, the assistant read the service documentation and reported
what it exposes: every invoice carries its instalments, with amount, due date, status and payment date. Only then
did we write the prompt, and its longest part is not "what to do": it is "decisions already made". Read only. Every
call goes through the Tool Gateway. Only the worker reads the key. Running an import again creates no duplicates.
Amounts are exact decimals. No test calls the real service.

An agent writes the code; the decisions stay upstream, in writing.

**The provider and the permission (2:10–3:40)**

The provider is the piece that talks to Fatture in Cloud. It can do only two operations: list issued documents and
list received ones. There is no generic command, and it does not read fields we do not need: no IBAN.

Every page of results is an action by the administrative agent, evaluated by the Governor. Look at this test: the
agent has no permission. The import stops, records "missing permission" and no request leaves for the service. Only
the owner grants the permission, from the Settings page.

**A repeatable job (3:40–5:00)**

The import is a queued job. It may run twice, because a queue does not guarantee otherwise. So it must give the same
result. I run the import twice: the second run changes nothing. Each document is compared with a fingerprint of the
one already stored.

And nothing is deleted. An instalment that disappears from the service is marked as removed. A document that is no
longer there is marked as no longer present. Unpaid instalments, instead, generate a deadline on their own: a
collection for issued invoices, a payment for received ones.

**The withholding tax defect (5:00–6:30)**

On delivery the agent reported a problem I had not asked it to look for. The payment status compared the amount paid
with the invoice total. But with withholding tax the customer pays less than the total, by law. This 1,220 euro
invoice, with one paid instalment of 1,020, would have stayed "partial" forever.

The agent proposed a new column. I chose differently: the status is computed from the instalments. At least one paid
instalment and none open: paid. One paid and one open: partial. The second prompt is this rule, with the test cases
written before the code.

**The page (6:30–8:10)**

The third prompt builds the page. Two views, issued and received. For each document: total, amount due, open amount
and status. When the amount due and the total differ, the page shows both and does not try to explain why.

Credit notes have their own label and do not look like money to collect. In the detail, removed instalments stay
visible, struck through. The only thing you can change is the link to a contract or a subscription.

Then the imports: the "Import now" button, the log with outcome and counts, and the connection status stated
honestly. Key not configured, permission not granted, ready. The key never appears.

**From the deadline to the invoice (8:10–9:10)**

While building the page, the second agent found three gaps in the API. The most important: a deadline born from an
instalment did not lead to the invoice. We had a rule, every deadline leads to the record it comes from, and here it
did not hold. The fourth prompt restores it, and along the way fixes the title of credit notes and the search by
name.

It is a good reason to have the interface built by a different agent from the one that wrote the API: it looks at
the work with fresh eyes.

**Closing (9:10–10:00)**

One thing must be said clearly: this code has never talked to the real account. Every test uses a fake service that
answers the way the documentation describes. For the first real import three steps of mine are missing: creating a
read-only key, writing it into the settings file from my own terminal, and granting the permission to the agent.
Then a short time window, to look at what comes in.

In the next episode we move on to commissions. See you soon.
