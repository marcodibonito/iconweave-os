# Episode 13 — The owner's consent

Planned length: about 10 minutes.

Status: being written. Outline and full script are written once the work is done.

## Goal

By the end of the episode a level L2 action no longer just stops: it asks for consent, the owner gives or denies it
from the dashboard on the exact content, and the approved action runs exactly once.

## Optimized prompts

### Prompt 1 — The approval engine

Origin: owner's request ("go ahead with the approval engine"), optimized with sections 11–14 and 27 of the baseline,
rule 3 of `CLAUDE.md` and the owner's four answers on scope, confirmation, pending requests and notification. Run by
an agent on the Opus 5.5 model.

```text
Build the approval engine: today an L2 action gets "consent required" and stops there.

Context: Governor and Tool Gateway exist. The Governor is pure and always answers REQUIRE_APPROVAL for an L2 action;
the Gateway records the decision and does nothing else. In the action ledger an L2 row can only exist with a linked
consent. Read `CLAUDE.md` (rules 1–4, 10, 11) and sections 12–14 of the baseline before starting.

Decisions already made:
- Consent states: pending → approved → consumed; pending → rejected; approved → expired; approved → revoked. Nothing
  else. Rejected, expired, revoked and consumed are never reused.
- A pending request stays until the owner decides. A given consent is valid for 48 hours.
- Consent is about the exact content: what gets approved is a fingerprint. The same logical action with different
  content is a conflict, not an update of the request.
- Only the owner decides, from the dashboard session. No agent and no external input can approve.
- Approving does not execute: it queues. The action restarts from a queued job and the Governor evaluates it again
  with the policy and permissions of that moment. Emergency stop, revoked permission or expired consent: it does not
  run.
- Consuming the consent and reserving in the ledger happen together or not at all. A redelivered job does not consume
  twice and does not call the provider again.
- L3 can never be approved.

What to do:
1. Pure consent rules, next to the Governor: states, transitions, checking a consent against an action.
2. The Governor receives the consent along with the action and decides: allowed, to be approved, denied with a
   precise reason.
3. Database: the consents table with enforced transitions, immutable content, no deletion, a single consumption. Each
   constraint with its test.
4. Tool Gateway: creates the request, consumes it with the reservation, expires old consents.
5. Worker: the job that restarts an approved action.
6. Owner API: list, detail with the exact content, decision with expected fingerprint and version, revocation, count
   of pending requests.

Constraints: tests before code, with IDs T01, T02, T04, T05, T07 from the catalogue; the Governor is never mocked;
fake provider only, no real service; do not touch the interface.

Verification: typecheck, build, tests and database tests, with the real outcome and the list of what is not covered.
```

### Prompt 2 — The approvals page

Origin: task derived from section 25 of the baseline ("Approval view") and from `docs/design/stile-dashboard.md`,
after the delivery of Prompt 1. Run by an agent on the Opus 5.5 model.

```text
Build the Approvals section of the interface: the owner must see exactly what they are about to approve.

Context: the API exposes the list of consents, the count, the detail with the exact content, the decision and the
revocation. The interface holds no domain logic: it asks the API and shows. The governance pages under Settings are
the model to follow. Today no real feature produces a request: the empty page must say so honestly.

What to do:
1. List: pending requests on top, then approved ones still valid, then the rest; status filter, pagination. For each:
   agent, operation in words, resource, maximum cost, when it was requested, status, expiry if approved.
2. Detail: the exact content that will be executed, field by field and as plain text; fingerprint, level, policy
   version, recipients. The history of the request and, if there is one, the action in the ledger with its outcome.
3. Decision: approve or reject, with confirmation; rejecting asks for a reason. The page sends the fingerprint and
   version the owner is looking at: if they changed in the meantime, the API refuses and the page says so and reloads.
4. Revocation of a consent that was approved and not yet used, with a reason and confirmation.
5. States to explain in words: approved does not mean executed; expired, revoked and rejected are never reused;
   consumed with a cancelled action; approved but not started because of an emergency stop or a missing permission.
6. Menu and Home: an Approvals entry with the number of pending requests. Labels for the new audit events and the new
   Governor codes in the governance pages.

Constraints: no invented data; the content of the action comes from an agent, so it is data and is shown as text,
never as markup or active links; no recomputing of status or expiry; Italian texts; no new library; do not touch the
API, the worker or the database.

Verification: typecheck, build and tests; then try it in the browser on free ports with a throwaway database and
requests created with the fake provider. Report the real outcome and what you could not try.
```
