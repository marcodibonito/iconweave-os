# Episode 69 — The evidence for gates G4 and G5

Expected length: about 10 minutes.

## Goal

By the end of the episode gates G4 (Autonomy) and G5 (Continuity), the ones for the Sprint 6 Go/No-Go, rest as much as
possible on numbers read from the database rather than on the owner's word. What the code can measure becomes system
evidence: L2 actions executed only with consent, no loosening of powers made by an agent, sales results, the trend of
required interventions, calls in flight during the stop closed with evidence. What the code cannot know stays an
attestation, stated as such. Minutes already signed remain readable with the codes of the time. The code still never
says "gate passed".

## Optimised prompts

### Prompt 1 — System evidence for G4 and G5

Source: owner's choice of 2/12/2026, "G4 and G5 minutes"; baseline section 28 (G4: "Sales/Dev results, measured costs,
replay without duplicates, 100% of unauthorised L2 cases blocked in the test"; G5: "Restore, kill switch, alarms, UNKNOWN
handling and operational owners"; "Grade D also requires an intervention rate falling for three weeks"; checklist: "no
L2 execution without consent; no self-escalation of powers"), section 26 (indicator calculation rules), section 27 (T01,
T16); episodes 54, 64, 65 and 67.

> Today G4 has two attestations (`L2_UNAUTHORIZED_BLOCKED`, `SALES_DEV_RESULTS`) and G5 two (`KILL_SWITCH_IN_FLIGHT`,
> `OWNERS_OPERATIONAL`). Some of these the system can read by itself. As in episodes 64 and 65, evidence the code can
> measure becomes system evidence; the rest stays with the owner.
>
> 1. **G4, new system evidence** (pure rules in `packages/core/src/gate-rules.ts`, facts in
>    `packages/database/src/gate-facts.ts`, counts only, `repeatable read, read only`, no migration).
>    - `L2_ONLY_WITH_CONSENT`: no ledger row of an L2 action without a consumed consent for the same action, agent and
>      hash; no L2 executed ⇒ not assessable. It is the check on real data; the battery stays the
>      `L2_UNAUTHORIZED_BLOCKED` attestation, which cites the load test of episode 67.
>    - `NO_SELF_ESCALATION`: no policy version that loosens (capabilities granted, widened or reactivated, caps raised)
>      written by an agent; the count of agents' restrictions is informative only.
>    - `SALES_RESULTS`, replacing the Sales part of `SALES_DEV_RESULTS`: at least one offer sent with consent and at least
>      one opportunity closed with a closing date (won or lost, from the outcome of episode 44); no offer sent ⇒ not met.
>    - `DEV_RESULTS`, an owner attestation, for the Dev part: the Coding Agent does not exist yet (D01 open) and the label
>      says so.
>    - `INTERVENTION_RATE_DECLINING` (for grade D): for the last three full weeks in the Europe/Rome time zone, the share
>      of judged reports marked "rework" or "rejected" over all judged, with the calculation rule of episode 47; met only
>      if it falls strictly for three weeks in a row; a week below the minimum sample ⇒ not assessable, with each week's
>      numbers.
> 2. **G5.**
>    - `KILL_SWITCH_IN_FLIGHT_RECONCILED`, replacing the `KILL_SWITCH_IN_FLIGHT` attestation: for each activation of the
>      stop, the ledger rows claimed before and not closed before the activation (in flight); met if there is at least one
>      and none is left `UNKNOWN` or `RECONCILING`; no call in flight ⇒ not assessable, with a pointer to the automatic T16
>      test and to the load test.
>    - `OWNERS_OPERATIONAL` stays an attestation: it is a fact about the organisation, not the database.
> 3. **Older minutes**: `SALES_DEV_RESULTS` and `KILL_SWITCH_IN_FLIGHT` are no longer attested but remain readable in
>    signed minutes, with a label saying they were earlier attestations, like `CRASH_RECOVERY` and `RESTORE_TESTED`.
> 4. **Interface**: `/impostazioni/gate/G4` and `/G5` show the new evidence in words with counts, reasons and links
>    (`/impostazioni/registro`, `/impostazioni/policy`, `/crm/consuntivi`, `/rapporti/costi`); the minute form asks for
>    item-by-item confirmation of the new unmet ones; demo in `/anteprima-stile`, also at 375 px.
> 5. **Tests**: without a database for every rule (met, not met, not assessable, edge cases of the three weeks and the
>    time zone); on real PostgreSQL for the facts, with another company that must not appear and the snapshot of a new
>    minute.

## Outline

- **0:00 – 1:00** The Sprint 6 gates: what the baseline asks for G4 and G5, and how much still rested on someone's word.
- **1:00 – 3:00** L2 only with consent and no self-escalation: two checklist lines read from the database.
- **3:00 – 4:30** Sales results yes, Dev no: splitting one piece of evidence to tell the truth about what does not exist
  yet.
- **4:30 – 6:30** Interventions falling for three weeks: Rome weeks, the latest verdict, the minimum sample.
- **6:30 – 8:00** The stop with calls in flight: recognising them in the ledger, and when they are closed with evidence.
- **8:00 – 9:00** What stays attested, and earlier minutes that remain readable.
- **9:00 – 10:00** The demo on a phone and the open points.

## Full script

We are at the end of Sprint 6, and Sprint 6 ends with a Go/No-Go. For gate G4, autonomy, the baseline asks for sales and
development results, measured costs, no duplicates and every unauthorised L2 action blocked; for G5, continuity,
restore, emergency stop, alarms, handling of uncertain outcomes and operational owners. In episode 54 we built the
minutes, and some of these items were still attestations: the owner wrote "I tested it" and the system believed it.
Today we move from word to numbers everything the code can really measure.

The baseline checklist has two plain sentences: no L2 execution without consent, no self-escalation of powers. The
database already prevents both, with triggers. But a minute wants evidence on real data, not a promise about the schema.
So the first new piece of evidence looks at every L2 action in the ledger and asks: does it have a consumed consent, for
the same action, the same agent, the same content? The negative answers must be zero. The second looks at the policy
history: no loosening written by an agent. Agents' restrictions are allowed, and we count them only for information.

Then the results. The baseline says "Sales/Dev" as if they were one thing, and a single attestation covered both. But we
do measure sales: offers sent after consent and opportunities closed, won or lost, with the closing date we added in
episode 44. Development we do not: the Coding Agent does not exist yet, because decision D01 on the pilot repository is
still open. So we split the evidence in two: the system measures the Sales part, the Dev part stays an attestation, and
the label says clearly why.

The fourth piece of evidence is for grade D autonomy: the owner's interventions must fall for three weeks. We use the
rule from episode 47: for each report the latest verdict counts, and "intervention" means "rework" or "rejected". We take
the last three full weeks, with boundaries at midnight in Rome, and compare the shares as the owner sees them, rounded.
If they fall strictly, the evidence is met. If a week has fewer than three judged reports, it is not assessed, and the
page shows every week's numbers: a small sample must not look like a success.

For G5, the stop with calls in flight. Until now it was an attestation that cited the automatic tests. Now the system
looks at every activation of the stop in the audit and finds the ledger rows that had started and were not yet closed at
that instant. If there were some, and they are now all completed, failed or cancelled (closed with a certain outcome),
the evidence is met. If there were none, it is not assessed, and it points to test T16 and to the load test. The ledger
does not store the exact time of the claim, so we derive it from the attempt count: we say so in the open points.

What the database cannot know stays an attestation: the L2 battery, which now cites the load test, the development
results and the operational owners. And minutes already signed do not change: the codes of the time remain readable,
with a label saying they were attestations. As always, the code never writes "gate passed": it shows the evidence and
leaves the decision to the owner.
