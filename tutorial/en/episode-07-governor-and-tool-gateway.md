# Episode 7 — The Governor and the Tool Gateway

Planned length: about 10 minutes. **In progress**: the outline and the full script are written when the work is done.

## Goal

By the end of the episode there is the mandatory gateway for every action towards the outside: a controller that
decides with fixed rules whether an action may start, and a ledger that prevents running it twice. No external
service is connected yet: everything is tested with a fake provider.

## Optimized prompts

### Prompt 1 — Governor, action ledger and Tool Gateway

Origin: task derived from step 4 of the development order in `CLAUDE.md` and from sections 11–14 and 27 of the
baseline. Run by an agent on the Opus 5.5 model; design decisions are made beforehand and stated in the prompt.

```text
Build the Governor, the external action ledger and the Tool Gateway, in a minimal version but with the full
guarantees. No real external service: test with a simulated provider.

Context: so far everything is entered by hand and nothing leaves the system. Before connecting invoices, mail and
calendar we need the single point every external action goes through. Read `CLAUDE.md` (non-negotiable rules 1–12)
and sections 11–14 and 27 of the baseline.

Decisions already made:
- The Governor is pure, deterministic code: no AI model decides a risk level or whether an action starts.
- Every operation has a level from L0 to L3 and declares whether it reads or produces an effect. Unknown operation
  or missing mandatory attribute: denied.
- L3 is always denied to agents. L2 requires the owner's consent: until the approval engine exists, an L2 action
  stays pending and does not start.
- Without a capability for agent and operation the action is denied, even a read. Granting a capability is an act
  of the owner, with a reason; the policy is versioned and never rewritten.
- Emergency stop: while it is on, the Governor denies everything except the notification.
- Every action with an effect goes through the ledger: one key per logical action, one execution. Same key with
  different content: conflict. Uncertain outcome: UNKNOWN state, no automatic retry.
- No open database transaction during the external call.
- Every refusal is recorded.

What to do:
1. The Governor as a pure package, with its tests without a database.
2. The tables for agents, policy versions, action ledger, audit events and emergency stop.
3. The Tool Gateway with the provider interface and a simulated provider that can fail, time out or answer twice.
4. The owner's routes: stop and resume, read and change the policy, read the audit.
5. The tests from the baseline catalog: T01, T03, T04, T05, T06, T07 and the emergency stop.

Constraints: tests before code; concurrency tests on real PostgreSQL; do not touch the interface.

Verification: typecheck, build, tests and database tests; report the real outcome and every choice made on your own.
```

### Prompt 2 — The governance page and the automated checks

Origin: task derived from section 25 of the baseline (Governance section of the dashboard) and from decision D02 (CI
with GitHub Actions). Run by an agent on the Opus 5.5 model.

```text
Build the page from which the owner governs the system, and add the automated checks on GitHub.

Context: Governor, action ledger and emergency stop exist in the API but have no page. The repository still lacks
the CI the documents describe.

Decisions already made:
- The emergency stop is the most important action on the page: always visible, with confirmation and a reason. The
  stop state is visible from every page.
- Granting a permission to an agent requires a reason and evidence; suspending and revoking require a reason.
- Audit and action ledger are read-only. Actions with an uncertain outcome are highlighted.
- The page clearly says that today no external service is connected.

What to do:
1. Settings page: stop state and command, agents and permissions with grant, suspend and revoke, policy version
   history, audit and action ledger with filters.
2. A notice on every page while the stop is on.
3. CI on GitHub Actions for every pull request and for main: type check, build, tests and tests on real PostgreSQL.

Constraints: do not change the API; no secrets in the CI configuration.

Verification: typecheck, build and tests; a live walk-through on a test database; the CI must be green on the pull
request.
```

## Outline

To be written when the episode is complete.

## Full script

To be written when the episode is complete.
