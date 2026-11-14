# Episode 13 — The owner's consent

Planned length: about 10 minutes.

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

### Prompt 3 — Restarting a blocked action and saying everything in the list

Origin: limits reported by the two agents when delivering Prompts 1 and 2 and decided by the owner ("Yes, do them").
Run by an agent on the Opus 5.5 model.

```text
Close two limits of the approval engine and one sentence that is no longer true.

Context: an approved consent whose action is denied on re-evaluation (emergency stop, permission removed, provider not
registered) stays approved and stuck until it expires: nothing restarts it, not even once the cause has been removed.
And the list of consents does not say whether a consumed consent produced a cancelled action, nor whether an approved
consent got blocked: you only find out by opening the detail.

What to do:
1. Restart: the owner can queue again the execution of a consent that is approved, not expired and not consumed. It
   is not a new approval and does not change the consent: it queues the same job, and the Governor evaluates again as
   always. The audit records who asked and when. With an expired, revoked or consumed consent: a clear refusal.
2. List: for each consent the API reports the status of the action in the ledger, if there is one, and the outcome of
   the last re-evaluation after approval. The interface shows them in the list with the same words as the detail, and
   the detail shows "Retry execution" only when it makes sense.
3. Audit: consent events link back to the request.
4. In the Settings page the sentence saying Gmail and Calendar "neither receive nor send anything" is no longer true:
   fix it with the real state.

Constraints: tests before code; the restart can never execute an action without going through the Governor, nor
consume twice; fake provider only; no data in the development database.

Verification: typecheck, build, tests and database tests; try in the browser the restart after an emergency stop has
been lifted. Report the real outcome.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:50 | Title, an L2 action that today stops at "consent required" | The last piece of action governance was missing |
| 0:50–2:10 | The four questions and answers, including the one against advice | Decisions belong to the owner, and get written down |
| 2:10–3:40 | Prompt 1: the consent states, the fingerprint | You approve exact content, not an intention |
| 3:40–5:10 | Approving does not execute: the queued job, the new evaluation | Between the yes and the action the world can change |
| 5:10–6:40 | The review: three missing tests sent back | Whoever decides does not take things on trust |
| 6:40–8:30 | Prompt 2: list, detail, approve, reject, revoke, two open tabs | The owner sees exactly what they approve |
| 8:30–9:20 | Content with markup shown as text | What an agent writes is data |
| 9:20–10:00 | What is missing: no real action, the empty page | The engine exists, the first real case does not |

## Full script

**Opening (0:00–0:50)**

Hi, welcome back. In episode seven we built the Governor: it decides whether an action may start. It already handled
three levels. For the fourth, actions that need my consent, it answered "consent required" and stopped. Today we
build what comes after that sentence.

**Four questions (0:50–2:10)**

Decisions first. What do I test it with? The engine only: today no real feature asks for consent. What does it take
to approve? The assistant recommended a code on every decision. I chose the session alone: it is faster, and it is
written in the decision log as a choice made against advice. A request I do not decide? It stays there. How am I
notified? From the dashboard, for now.

**You approve a fingerprint (2:10–3:40)**

The first prompt fixes the states: pending, approved, consumed. Or rejected, expired, revoked. Nothing else, and none
of these is ever reused.

The key word is fingerprint. I do not approve "send an email to that customer". I approve that text, to that
recipient, at that cost: exact content, reduced to a fingerprint. If the agent changes a comma, the fingerprint
changes, and a new consent is needed.

**Approving does not execute (3:40–5:10)**

This is the most important choice. When I press "Approve" nothing starts: a job is queued. When the job starts, the
Governor evaluates the action again from scratch, with the permissions of that moment. If in the meantime I pressed
the emergency stop, or took the permission away from the agent, the action does not start and the consent is not
consumed.

And when it does start, consumption and the reservation in the ledger happen together. A job delivered twice does
not consume twice.

**The review (5:10–6:40)**

The agent delivers and declares five scenarios from the catalogue covered. The assistant reads again and finds one
that is not covered as asked: the failure after the effect. It sends it back, with two more edge cases.

The result is interesting: the code was already right, not a line changed. The tests were missing. But without the
test, "it is already right" is an opinion.

**The page (6:40–8:30)**

The second prompt builds the page. Pending requests on top. In the detail, the exact content, field by field, and
the fingerprint. I approve: the detail says "approved does not mean executed". I reject without a reason: it does not
let me.

Now I open the same request in two tabs. In the first I approve. In the second, left behind, I try to reject: the
page tells me the request has changed and my choice was not recorded. It always sends the version I am looking at.

**Data, not an instruction (8:30–9:20)**

Look at this request: the content has a link and a script inside. The page shows them as text, letter by letter.
What an agent writes is data: it never becomes a page, a link, a command.

**Closing (9:20–10:00)**

One last thing, born from the delivery. An action that was approved and then blocked stayed stuck until it expired.
The third prompt adds "Retry execution": it is not a new consent, it queues the same job again, and the Governor
decides again. I try it: I approve with the emergency stop on, it does not start; I lift the stop, retry, executed.

What is missing, because it has to be said. Today the page is empty: no real feature asks for consent. And the
Telegram notification is not there yet.

The engine exists, with its tests. The first real case will come with sending emails. See you next time.
