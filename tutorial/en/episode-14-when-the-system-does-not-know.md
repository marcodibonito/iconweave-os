# Episode 14 — When the system does not know

Planned length: about 10 minutes.

Status: being written. Outline and full script are written once the work is done.

## Goal

By the end of the episode an action left in an uncertain state has a way out: the owner restarts the check with the
provider and, if that is not enough, closes the case by hand with written proof.

## Optimized prompts

### Prompt 1 — The owner's reconciliation

Origin: owner's request ("go ahead with the owner's manual reconciliation"), optimized with sections 13–15 of the
baseline, rules 4 and 7 of `CLAUDE.md` and the owner's three answers on order, declarable outcomes and proof. Run by
an agent on the Opus 5.5 model.

```text
Give the owner a way to close an action left in an uncertain state.

Context: when a call to an external service does not return a certain outcome, the action stays "uncertain" in the
ledger and nothing retries it: that is the rule that prevents a double effect. Today it leaves that state only if the
worker, during its own job, finds the proof with the provider by itself. The owner sees it in the ledger but can do
nothing. Read `CLAUDE.md` (rules 4, 5, 7, 10) and section 14 of the baseline before starting.

Decisions already made:
- Automatic check first: the owner restarts it from the dashboard. The worker runs it, because only the worker has the
  providers and the credentials; the API queues it.
- Closing by hand opens only if the last check did not conclude or the provider cannot verify.
- By hand you can declare "happened" or "did not happen". A description of what was checked and where is always
  required; for "happened" the reference of the effect at the service; for "did not happen" how a second effect is
  avoided.
- Whatever the outcome, the same logical action is never executed again. No new key to get around the block.
- Only the owner decides, from the session. Every step stays in the audit with who, when and the proof.
- An action uncertain for more than 24 hours is flagged.

What to do:
1. Worker: the job that checks one ledger row, repeatable, recording the outcome even when it does not conclude or
   the provider cannot verify.
2. API: starting the check; closing by hand with the proof; what is allowed for each row; the count of uncertain
   actions and of those beyond 24 hours.
3. After a manual close the features that depend on that action resume correctly: the calendar sync for that deadline
   and a linked consumed consent.
4. Interface: in the action detail the two commands with explanations, the proof form with confirmation, the history
   of checks; in the ledger and on Home the uncertain actions highlighted, with those beyond 24 hours set apart.

Constraints: tests before code, with IDs T05, T06 and T16 from the catalogue; the Governor is never mocked; fake
providers only; ledger transitions stay the ones enforced in the database; the written proof is data and is shown as
plain text.

Verification: typecheck, build, tests and database tests; try the full round in the browser. Report the real outcome
and what is not covered.
```
