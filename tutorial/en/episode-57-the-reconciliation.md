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

### Prompt 2 — Sure proposals and bulk confirmation

Origin: the owner's request of 25/11/2026 ("in the reconciliation, highlight the invoices matched automatically; add
a checkbox for multiple operations"), with the choices "sure proposals highlighted" and "confirm and discard".

> In the reconciliation there are dozens of proposals and almost all of them are obvious. Make the sure ones visible
> and let the owner confirm or discard them in bulk, without the code deciding on its own.
>
> 1. **Proposal grade**, a pure rule in `packages/core/src/payment-match-rules.ts`: `confidence` is `sure`, `likely`
>    or `to_choose`. Every ambiguous proposal is `to_choose`. A proposal is `sure` only if it is not ambiguous, its
>    movement and instalments appear in no other proposal, the dates are at most `PAYMENT_MATCH_NEAR_DAYS` days apart,
>    and at least one detail matches the document (invoice number in the remittance text or reference, or counterparty
>    name equal or in the remittance text). The others are `likely`. The grade goes out through the contracts and the
>    API, with its reasons as closed codes. It is for ordering and highlighting: it confirms nothing.
> 2. **Highlighting**: in the proposal list the sure ones carry a "Sure proposal" mark and a highlighted row. The mark
>    does not rely on colour alone (icon plus text). The "to choose" ones stay marked as today. There is a grade filter
>    (`?grado=sure|likely|to_choose`) following the common list rule.
> 3. **Bulk operations**: a checkbox on every sure or likely proposal, none ticked on opening; "to choose" ones have no
>    checkbox and are decided one at a time. "Select the sure ones" ticks only the sure ones on the page; "Clear the
>    selection"; count and sum of the selection, in exact cents, as an aid only. "Confirm the selection" asks for a
>    confirmation that repeats how many there are, the sum and the invoices. "Discard the selection" asks for a single
>    required reason for all of them, plus the confirmation.
> 4. **API**: `POST /payment-matches/batch` (at most 50 proposals, each with its allocations) and
>    `POST /payment-matches/discard/batch` (at most 50, one reason). Each proposal gets its own transaction and the
>    usual rules (database guardians, advisory lock, residuals). The outcome is per proposal, success or rejection with
>    the code: one that fails does not stop the others or undo those already confirmed. Concurrent confirmations never
>    give double matches. The requests run under `OwnerSessionGuard`, with the company from the session.
> 5. **Outcome**: the reloaded page says how many were confirmed, discarded and failed, with the reason in words for
>    each.
>
> No model, no write to Fatture in Cloud, no automatic confirmation. Tests: the grade rule, a batch with mixed
> successes and rejections on real PostgreSQL, the forms, and demos in `/anteprima-stile`, phone width included.

### Prompt 3 — Only what is still open

Origin: the owner's request of 25/11/2026 ("you must reconcile only what is still open; if a document is reversed it
is no longer to be collected"). On the real data, read only: 133 instalments already paid in Fatture in Cloud were
among the candidates and 5 instalments were open; three issued invoices are reversed by credit notes, with their
instalments marked `reversed` by Fatture in Cloud.

> Reconciliation is for closing what is still to be collected or paid: an instalment that Fatture in Cloud already
> shows as paid is no longer matched, and a reversed document is no longer to be collected.
>
> 1. **Open instalment**, a single pure rule in `packages/core/src/payment-match-rules.ts`, used by proposals, manual
>    matching, batches and situations. An instalment is open only if all of these hold:
>    - status `not_paid`;
>    - not removed and not reversed;
>    - amount above zero and residual above zero;
>    - document still present in Fatture in Cloud (`missing_since` null);
>    - document not reversed: none of its instalments is `reversed`.
>
>    A document with even one reversed instalment is reversed as a whole: none of its instalments is matched. Fatture in
>    Cloud says what is reversed. The code never infers it from similarities between credit notes and invoices (same
>    client, same amount): those stay data only.
> 2. **Closed codes**: the reasons an instalment cannot be matched are new invalid-reason codes.
>    `INSTALLMENT_PAID_IN_FIC` when it is paid in Fatture in Cloud, `DOCUMENT_REVERSED` when the document is reversed,
>    `DOCUMENT_MISSING` when the document is no longer present. They are added to the existing ones for a removed or
>    reversed instalment.
> 3. **Database**: new migration 0053 (never edit 0052), redoing the allocation guardian with the same conditions,
>    under the same lock. Matches already confirmed stay valid and can be cancelled as before: the rule applies only to
>    new allocations.
> 4. **API**: proposals, `POST /payment-matches`, batches and manual-match candidates use only open instalments; an
>    instalment that is not open ⇒ 422 `PAYMENT_MATCH_INVALID` with the reason. The `paid_in_fic_without_movement`
>    situation is no longer "to check": an instalment paid in Fatture in Cloud is closed and is counted apart in the
>    summary as "closed in Fatture in Cloud, not to reconcile". Reversed ones are counted apart too.
>    `paid_at_bank_not_in_fic` stays, because episode 58 needs it.
> 5. **Interface**: on `/banca/riconciliazione`, the movement page and the invoice page, only open instalments can be
>    chosen. The page of an invoice that is paid, reversed or no longer present says in words why it is not matched.
>    The page notes state the rule. The demos are updated.
>
> Tests: the rule on every case (paid, reversed, document with only one reversed instalment, reversed credit note,
> document no longer present, zero residual); the guardian on real PostgreSQL, including a match confirmed before 0053
> on a paid instalment, which stays valid and can be cancelled; API and interface. No model, no write to Fatture in
> Cloud.

### Prompt 4 — The operation details

Origin: the owner's report of 25/11/2026 ("reconciliation doesn't work, and neither does reading the bank statement:
column C holds the operation details"), with the Intesa movement list in Excel, read locally and not saved. What the real
data shows:
- column C "Dettagli" (up to 244 characters: the real remittance text, the payer, "SALDO FT 42") ends up in the
  reference, which holds 140 characters and truncates silently;
- matching looks for the name only in the "Operazione" column and for the invoice number only in the truncated
  reference;
- no bank movement has a counterparty, because the name sits inside "Operazione".

> A bank statement in Excel or CSV often has, besides the short description, a long details column with the real
> remittance text. It must be read in full, kept, shown and used in reconciliation.
>
> 1. **Profile**: a new optional `details` column ("Operation details") in the CSV and Excel reading profile, by header
>    or letter, up to 2000 characters, never silently truncated: over the cap there is a row error with row and column.
>    The reference (140 characters) and the other short texts are no longer truncated silently either: over the cap
>    there is an error. The profile preview shows the parsed details.
> 2. **Database**: new migration 0054 with `bank_transactions.details` (text, at most 2000 characters, not blank when
>    present). Details are not part of the dedup key: the same file read with the new profile recognises the movements
>    already uploaded. A movement already present without details receives them once, when a file brings them
>    ("enrichment"). It is the only change allowed on movements, from null to a value, enforced by a trigger; everything
>    else stays immutable. The upload counts and shows the enriched movements.
> 3. **Reconciliation**: the invoice number is looked for in the details too, with the usual rule (`FT 42` counts for
>    invoice 42). The counterparty name (`NAME_IN_REMITTANCE`) is looked for in description and details together. The
>    "sure" grade takes these matches into account too.
> 4. **Interface**: details are shown in the movement list (shortened in the view, in full on hover or in the movement
>    page), in the movement page, in the proposals and in manual matching; movement search looks in the details too. The
>    profile has the "Operation details" field with its explanation, and the common values proposed for Intesa Sanpaolo
>    files (Data, Operazione, Dettagli, Importo) stay proposed and unsaved until the owner confirms them.
> 5. **Tests**: profile with details (long, empty, over the cap); dedup unchanged between old and new profile;
>    enrichment once only, and refused if the movement already has details; reconciliation with the invoice number and
>    the name only in the details; interface and demos, phone width included. Invented fixtures, never real data.
>
> No model, no write to Fatture in Cloud. IBANs and counterparty names in the details are personal data: never in logs,
> notifications or towards models.

### Prompt 5 — Uploading the same file again with a new profile

Origin: the owner's report of 25/11/2026. After updating the profile, uploading the Intesa movement list again shows
"This file has already been uploaded: its movements are already there. Nothing was uploaded.", and the 294 movements do
not receive the details.

> Uploads are unique on `(organization_id, file_sha256, statement_index)`: the same file never goes in again, even when
> the reading profile has changed and the file would bring the details.
>
> 1. **Rule**: for CSV and Excel the same file can be uploaded again only with a profile version different from those of
>    the earlier uploads of the same file. With the same version it stays 409 `BANK_STATEMENT_DUPLICATE`, with the
>    earlier upload and a message saying "already uploaded with this profile". Nothing changes for CAMT.053, which has no
>    profile.
> 2. **Database**: new migration 0055 (never edit the earlier ones). It drops `bank_statement_imports_file_uq` and adds
>    two partial unique indexes: `(organization_id, file_sha256, statement_index)` without a profile and
>    `(organization_id, file_sha256, statement_index, profile_id)` with one. Two concurrent uploads of the same file with
>    the same profile ⇒ only one.
> 3. **Outcome**: uploading an already known file with a new profile says how many movements are new, already present
>    and enriched. The upload page flags it as "same file as an earlier upload, read with profile version N", linking to
>    the earlier upload.
> 4. **Tests**: same file and same profile ⇒ 409; same file and new profile ⇒ uploaded, no duplicates, details added; a
>    third time with the same new profile ⇒ 409; CAMT unchanged; concurrent uploads.

### Prompt 6 — The invoice cited in the details

Origin: the owner's report of 25/11/2026. The 4 Sep movement of €4,880 has "SALDO FT 38" in its details, yet the code
proposes it for invoice 42. Invoice 42 has the same amount, the same client, and is the only instalment still open.
Invoice 38, however, is paid in Fatture in Cloud on 4 Sep itself, and invoice 42 was issued on 2 Nov, two months after
the transfer. The owner also asks to use AI to read the text. That is not done: reconciliations are computed only by
deterministic code (baseline, section 36), and the details contain counterparty names and IBANs, which do not go to
models. Instead, the code reads the text more carefully.

> A movement whose details cite a specific invoice pays that invoice, not another one with the same amount.
>
> 1. **Cited invoices**: a pure rule `citedInvoiceNumbers(text)` in `packages/core/src/payment-match-rules.ts`. It reads
>    description and details together and finds the numbers that follow an invoice word, in every spelling used in
>    remittance texts: FT, FT., Fatt, Fatt., Fat, Fat., Fattura, Fatture, Fatt.n., Ft n., n., nr, num, rif, also glued
>    to the number (FT38, FT.38, FT/38, FT-38, n.38). It also handles lists and short ranges: "FT 38 e 39", "FT 38, 39",
>    "FT 38-39" when the second is greater and the gap is small. A number with the year (38/2026, 38-2026) counts as 38.
>    These do not count as invoice numbers:
>    - dates;
>    - amounts;
>    - long codes (COD.DISP., CRO, TRN, IBAN, more than 8 digits);
>    - numbers not preceded by an invoice word.
> 2. **Contradiction**: if a movement cites at least one invoice and none of the proposal's instalments belongs to a
>    cited invoice, the proposal is not created. It is counted apart as "cites another invoice" (`CITES_OTHER_INVOICE`).
>    If the cited invoices are closed in Fatture in Cloud, the movement page says so: "Pays invoice 38, already closed in
>    Fatture in Cloud", with a link. If the cited invoice does not exist among the counterparty's invoices in the right
>    direction, the page says so and the proposal is at most "to choose".
> 3. **Date**: a movement dated before an invoice's issue date is not proposed for that invoice (`BEFORE_ISSUE_DATE`),
>    unless it cites it explicitly (advance payment).
> 4. **Manual matching**: it is always possible, because the choice is the owner's. But if the movement cites another
>    invoice or comes before the issue date, the confirmation warns in words.
> 5. **Interface**: proposals, the movement page and manual matching show "Invoices cited in the details: 38", linking
>    to the invoice when it exists; the summary counts the excluded proposals by reason. Demos with this case,
>    anonymised.
> 6. **Tests**: every spelling, glued numbers, lists, ranges, year, long codes and dates that must not count; the 4 Sep
>    case rebuilt with invented data (cited 38 closed, open 42 with the same amount ⇒ no proposal); a movement with no
>    citations behaves as before; a test on real PostgreSQL and on the interface.
>
> No model: reading the text is pure, repeatable code.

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
