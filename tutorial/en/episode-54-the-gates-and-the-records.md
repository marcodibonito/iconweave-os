# Episode 54 — The gates and the records

Expected length: about 10 minutes.

## Goal

By the end of the episode the owner has a page for gates G1–G5. For each gate he sees the evidence the system can
measure by itself and the evidence he must attest, and he records the decision: Go, limited Go or No-Go. The system
never decides in his place.

## Optimised prompts

### Prompt 1 — Gate register and decision records

Source: owner request of 23/11/2026 («Ok, continuiamo», chose «Gates and records»).
References:
- baseline, section 28: table of gates G1–G5, acceptance checklist and «Decision record» (version, evidence, residual
  defects, capabilities, budget, delegation length, owner, revocation conditions, review date);
- baseline, section 27: catalogue of tests T01–T16;
- baseline, section 29: Sprint 5 ends with gate G3.

Rules 1, 6 and 9 apply. The detailed design was written by the assistant. Run by an agent using the Opus 5.5 model.

```text
Add the register of gates G1–G5 with the owner's decision records. No real calls.

1. Pure rules: for each gate, the closed list of evidence from section 28.
   - «System» evidence: computed by the code from the data, with outcome met, not met or not assessable and the
     reason.
   - «Owner» evidence: tests T01–T16, restore, reviews. The code cannot measure these: the owner attests them in the
     record, with a note.
   - No automatic overall outcome: the code never says «gate passed».
2. Versioned record, append-only, one history per gate:
   - decision Go, limited Go or No-Go;
   - released version, attested evidence with its note, residual defects, allowed capabilities, approved budget,
     delegation length, owner, revocation conditions, review date and reason;
   - a snapshot of the system evidence at signing time, with its hash;
   - a Go with unmet evidence requires confirming each item one by one, as for overrides;
   - a No-Go requires the conditions for resubmitting the gate.
   The record does not change policy, capabilities, budget or autonomy: it is a document.
3. API under the owner's session: list of gates, gate page with evidence and history, new record with the expected
   version, record history. Audit in the same transaction.
4. Interface:
   - in Settings the «Gate» tab: one panel per gate with the evidence status and the latest record;
   - the gate page with the evidence in words and links to the pages that prove it;
   - the record form with confirmation, and the record in printable form.
   The old G1 record in `docs/gate/` stays historical only.

Check: typecheck, build, tests and PostgreSQL tests; test in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · The calendar doesn't decide: the gates do, but the owner signs them.
- **1:00–3:00** · The five gates and their evidence: what the system measures and what it can't.
- **3:00–5:00** · The record: version, capabilities, budget, owner, revocation, review; the evidence snapshot.
- **5:00–7:00** · A Go with missing evidence: confirm it item by item. A No-Go: the conditions to resubmit.
- **7:00–9:30** · In the browser: the «Gate» tab, the G3 page, the printable record.
- **9:30–10:00** · The record is a document: it switches nothing on by itself.

## Full script

The roadmap does not move with the calendar: it moves with the gates. The baseline has five: Foundations, Operations,
Replaceability, Autonomy and Continuity. For each it asks for precise evidence and a decision record.

Some evidence the system can measure by itself: is there a second model adapter? Is there a completed comparison? Are
there uncertain actions open for more than a day? Some it cannot. That tests T01–T07 passed, or that a restore
succeeded, is attested by the owner, with a note.

The code never says «gate passed». It shows the evidence, and the owner signs the record: Go, limited Go or No-Go. The
record carries the version, the allowed capabilities, the approved budget, the delegation length, the owner, the
revocation conditions and the review date, plus a snapshot of the evidence at signing time.

A Go with unmet evidence must be confirmed item by item. A No-Go must state under which conditions the gate comes back.
Above all, the record is a document: it does not change policy, capabilities or budget. Those are changed from their
own pages, under their own rules.

In the browser we open the «Gate» tab, look at G3 and print a record.
