# Episode 83 — The first record, guided

Expected length: about 10 minutes.

## Goal

By the end of the episode the owner has a guide that leads to signing a first gate record. The guide says which gate to
take first and why, what is missing today for each piece of evidence, how to fix it with links to the right pages, how to
check what the owner must attest (which tests, which commands, which reports), and what each possible decision implies.
The decision stays the owner's: the guide neither proposes it nor pre-fills anything.

## Optimized prompts

### Prompt 1 — The record guide

Source: baseline, sections 27, 28 and 29 (gates, checklist and decision record); rules 9 and 11; the owner's choice of
11/12/2026, "Guided first record", because without records no delegation can be granted.

> The G1–G5 records have existed since episode 54, but none has been signed. Each gate's page lists its evidence; what is
> missing is the path that explains what to do.
>
> 1. **Where to start**: a page `/impostazioni/gate/guida` showing for each gate how many system evidence items are met,
>    how many are not and how many attestations are needed, and explaining the baseline order (G1 first, then G2…). The
>    code "recommends" no gate as ready or not ready: it shows the state and the order.
> 2. **For each system evidence item not met or not assessable**: what it means, what to do to change it (for example give
>    a verdict on a report, close an uncertain action by hand, run a restore test) with a link to the right page and, where
>    needed, the filter. A catalogue of remedies by code and reason, with a test that fails if a code or reason has none.
> 3. **For each attestation**: how to check it, i.e. which automated tests cover it (file and test name, checked by a test
>    that fails if they disappear), which commands to run (`pnpm test:db`, `pnpm load:test`, `pnpm security:test`) and which
>    reports to cite. Where an attestation cannot be given today (for example G2's accepted code change and independent
>    review, without the Coding Agent: D01) the guide says so.
> 4. **The possible decisions**: Go, limited Go, No-Go, with what each implies (delegations, review, conditions for coming
>    back) and what the system will ask to confirm. No verdict words, no proposed decision.
> 5. **On to the form**: the guide leads to the chosen gate's record form, without pre-filling the decision. Notes the owner
>    writes in the guide for attestations can carry over to the form only if the owner wrote them.
>
> No migration unless needed; if the API does not already give what is needed, a read is added. Demo in `/anteprima-stile`.

## Outline

- **0:00 – 1:30** Five gates, no records: why without a record no delegation switches on.
- **1:30 – 3:00** Where to start: the baseline order, and a guide that does not choose for you.
- **3:00 – 5:00** What is missing and what to do: a remedy for each evidence item and each reason.
- **5:00 – 7:00** Attestations: which tests cover them, and a test that checks they exist.
- **7:00 – 8:30** G2 today: two items that cannot be attested, and what that implies.
- **8:30 – 10:00** From the guide to the form: notes carry over only with two clicks, the decision never.

## Full script

For weeks Iconweave OS has been collecting evidence for the baseline's five gates. Automated tests, consumed consents,
attributed costs, restore tests. But no record has been signed yet, and without a record no delegation to the CEO can be
switched on. The reason is simple: each gate's page says what is missing, but not what to do.

Today we add a guide. It opens from Settings, under Gates. At the top it says straight away what it does not do: it does
not decide, it does not propose a decision, it does not fill in the record.

The first part is called "Where to start". The baseline puts the gates in order: first G1, the foundations, then G2,
operations, and so on. The guide shows the state of all five in the same order. It marks none of them as ready: which gate
to take on, and when, is the owner's choice.

Then, for each gate, a card. For each piece of evidence missing today, the guide says what it means and what to do. No
accepted report? Open the ones without a verdict and give the verdict you really think, because a verdict given just to
make the data appear is not evidence. Each piece of advice links to the right page, already filtered. And a test checks
that every evidence item and every reason has its remedy, and that every link leads to a page that exists.

Then the attestations, the things the owner declares in person. Here the guide says how to check them: which automated
tests cover them, with the exact file and title, which commands to run, which reports to cite. Thirty tests cited. If
tomorrow one of them is renamed or disappears, a test of the guide fails: the guide cannot point to something that is no
longer there.

There is an honest case to state. Gate G2 asks for two attestations about the Coding Agent: an accepted code change and an
independent review. The Coding Agent does not exist today, because decision D01 is still open. The guide says it plainly:
those two items cannot be attested today. The decisions that record this are a limited Go or a No-Go. Which of the two is
the owner's choice.

The last step is the record form, which stays as it always was. While reading the guide, the owner can write notes on the
attestations. The notes carry over to the form only with two explicit clicks; they stay in the browser tab and never go in
the address or to the server. They only fill empty fields. No "I attest" box is ticked, and the decision is never
pre-filled. The owner signs the record, in their own words.
