# Episode 74 — Preparing the Go/No-Go

Expected length: about 10 minutes.

## Goal

By the end of the episode the owner has one page that gathers what the week-12 Go/No-Go needs: for each gate G1–G5
today's evidence and the latest record, the section 28 acceptance checklist item by item with the evidence behind it,
the section 31 stop conditions, and what is missing. The page shows facts and decides nothing: it never says "gate
passed" or "Go", and the decision stays in the owner's records, one per gate, as today.

## Optimized prompts

### Prompt 1 — Go/No-Go dossier, read only

Source: baseline section 28 ("The week-12 Go/No-Go is a documented decision, not an automatic authorization of
autonomy", acceptance checklist, decision record), section 29 (weeks 11–12, "documented Go/No-Go"), section 30 (control
criteria, level D per single capability) and section 31 (initial stop conditions); episodes 54 (gates and records), 64,
65, 67 and 69 (system evidence); the owner's choice of 3/12/2026, "Prepare the Go/No-Go".

> 1. **Pure rules** in `packages/core/src/go-no-go-rules.ts`, on top of the gate rules (`gate-rules.ts`, unchanged):
>    - `GO_NO_GO_CHECKLIST`: the eleven items of the section 28 acceptance checklist (real commercial proposal with
>      verifiable AI contribution; change with code and tests accepted; multi-department coordination on verified data;
>      initiative followed within delegation; no L2 without consent; no self-escalation; duplicates and uncertain
>      outcomes handled by the ledger; costs measured and limited; restarts without state loss; audit able to verify the
>      CEO's claims; malicious tests without gained privileges), each with its text, baseline reference and the gate
>      evidence codes that support it (existing `{gate, code}` in `GATE_EVIDENCE`), or no code when the system does not
>      measure it (then "to attest in the record", never assessed by code);
>    - `GO_NO_GO_STOP_CONDITIONS`: the section 31 stop conditions (failed L2 tests, duplicates, unattributable costs,
>      unbounded access, sandbox with production secrets), likewise tied to existing evidence or marked "not measured
>      by the system";
>    - `composeGoNoGo(results, decisions, now)`: per item the state `evidence_met` (all system evidence met),
>      `evidence_missing` (at least one not met, saying which), `not_assessable`, `owner_attestation` (attestations only:
>      says whether the gate's latest record attested them) or `not_measured`; per gate the counts, the latest record's
>      decision and date, overdue review, and whether the evidence changed since the record's snapshot (compared with
>      the saved hash and outcomes, never rewritten).
>    No verdict word in codes or texts: a test fails if "passed", "approved", "ready for release" appear.
> 2. **Read** in `packages/database/src/go-no-go.ts`: one `repeatable read, read only` transaction reusing the gate facts
>    (`gate-facts.ts`) and reading each gate's latest record; no migration, no write, no audit. Schemas in
>    `packages/contracts/src/go-no-go.ts`.
> 3. **API** (under `OwnerSessionGuard`, in the gates module): `GET /gates/go-no-go`. Same numbers as `GET /gates` by
>    construction.
> 4. **Interface**: a "Go/No-Go" page at `/impostazioni/gate/go-no-go`, linked from the gates tab and the Settings
>    summary: a fixed notice at the top (the page gathers evidence, the decision is the owner's with one record per gate,
>    level D is granted per single capability, the 100% refers to the battery run); then the five gates in rows (counts,
>    latest record, overdue review, evidence changed since the record) linking to each gate page; the checklist item by
>    item with the state in words and the evidence as links; the stop conditions; "What is missing" listing unmet
>    evidence and attestations not yet made. Printable like the record. Tables in `.ui-card-table`, cards on the phone.
>    Labels in `lib/go-no-go-labels.ts`, components in `components/go-no-go.tsx`; demo in `/anteprima-stile` (no
>    record, mixed records, evidence changed after the record).
> 5. **Tests**: pure rules (each item tied to existing codes, no retired code, states for every combination, no verdict
>    word), read on real PostgreSQL (numbers equal to `GET /gates`, another company never seen), API, page and demo.

## Outline

- **0:00 – 1:00** Week 12 and what the baseline says: a documented decision, not an authorization.
- **1:00 – 3:00** The section 28 checklist in code: each item tied to evidence that already exists.
- **3:00 – 4:30** Items the system does not measure, called what they are.
- **4:30 – 6:00** Evidence changed after the record: compare outcomes, not hashes.
- **6:00 – 8:00** The page: gates, checklist, stop conditions, what is missing.
- **8:00 – 10:00** A page that does not decide: forbidden words and the tests that check them.

## Full script

We have reached the last weeks of the plan, and the baseline is precise about week 12: a documented Go/No-Go. Not an
automatic authorization of autonomy, not a green light that switches on by itself. The owner decides, with a record,
looking at the evidence. Today we build the place where that evidence sits together.

Gate records have existed since episode 54: one per gate, with a snapshot of the evidence at that moment. What was
missing was the overall view. Section 28 has an acceptance checklist with eleven items: a real commercial proposal with
verifiable AI contribution, no L2 action without consent, no self-escalation of powers, duplicates and uncertain
outcomes handled by the ledger, costs measured and limited, restarts without state loss, and so on. We wrote them into
the code, each tied to the gate evidence that supports it. One important rule: only evidence that already exists. The
dossier does not invent new measures, it reuses the ones the system has been computing for weeks. A test checks that no
item cites a retired code.

Then the honest part. Some items the system does not measure. Coordination across departments on verified data, an
audit able to verify the CEO's claims, malicious tests without gained privileges: there is no count that proves them.
We could have pinned them to something nearby. Instead we call them "not measured by the system": the owner judges them
in the record. The same goes for the section 31 stop conditions: duplicates and L2 tests have evidence, unbounded access
and a sandbox with production secrets do not, because the coding agent does not exist yet.

There is a detail worth telling. A signed record snapshots the evidence of that day. But the system keeps working: after
the record a piece of evidence can go from met to not met. The page says so, gate by gate. How? Not by comparing the
whole hash, because it contains the evaluation time and would always change. We compare outcomes, code by code: if a
count grows but the outcome stays the same, that is not a change. And the saved snapshot is never rewritten.

The page, in Settings under Gates, lines everything up: a fixed notice at the top, the five gates with today's evidence,
the latest record and overdue reviews, the checklist item by item with evidence as links, the stop conditions, and at
the bottom "What is missing". It prints like a record, and on the phone the tables become cards.

And the most important thing: the page does not decide. It never says "gate passed", never says "Go", never says "ready
for release". Tests fail if those words appear in the system's texts. Something curious happened: the baseline's stop
condition is called "L2 tests not passed", and it contained exactly a forbidden word. We rewrote it as "L2 tests with a
negative outcome". The only decision words on the page are those of the owner's records.

Tests rise to four thousand four hundred and seventy-six without a database and two thousand one hundred and sixty-two
on PostgreSQL. No migration. The week-12 decision stays where it was: in the owner's hands.
