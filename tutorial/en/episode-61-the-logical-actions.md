# Episode 61 — The logical actions

Expected length: about 10 minutes.

## Goal

By the end of the episode the owner opens «Azioni» in Settings and follows each agent action from start to finish,
from the request to the outcome:

- the Governor's decision;
- the consent, if one was needed;
- the reservation in the ledger;
- the call to the provider and the outcome;
- any reconciliation.

This is the per «logical action» view the baseline describes. From here the owner can also start verifying an
uncertain outcome, which never re-runs the effect.

## Optimised prompts

### Prompt 1 — Reading and verifying logical actions

Source: baseline v3.2, section 15, «API di riferimento proposte»:

- `GET /api/v1/actions/{id}`: «authorised state and result; no new execution»;
- `POST /api/v1/actions/{id}/reconcile`: «starts an allowed verification; not a retry of the effect».

Endpoints still to build according to `CLAUDE.md`. The owner's choices of 27/11/2026:

- reading and verification for now. `POST /api/v1/actions`, an agent registering an action, waits for D04, because
  there is no machine-to-machine authentication for agents yet;
- the interface in a new Settings tab.

> The owner wants to see each agent action as a single story, from the logical action (`logical_action_id`) to the
> outcome, and start from there the verification of an uncertain outcome. Nothing is created, changed or re-run. No
> generic entry point that runs commands.
>
> 1. **Pure composition** in `packages/core` (or in `packages/contracts` if the interface needs it too), never stored.
>    - For one logical action it brings together:
>      - the audit events with that `logical_action_id` (Governor decisions, outcomes, refusals, reconciliations);
>      - the consent (`approvals`), if any;
>      - the `external_action_ledger` row, at most one per logical action: check this in the schema and write the
>        test.
>    - From these it derives:
>      - a closed **state**, for example `denied`, `awaiting_approval`, `queued`, `approved_not_executed`, `rejected`,
>        `approval_expired`, `approval_revoked`, `blocked`, `executing`, `completed`, `failed`, `uncertain`,
>        `reconciling`, `cancelled`, `manually_reconciled`;
>      - the level and the operation (with «read» or «effect» from `OPERATIONS`);
>      - agent, resource, payload hash and policy version;
>      - the **history** in time order.
>    - There is one rule for list and page.
>    - Operations no longer in the registry keep the usual label.
>    - An action denied by the Governor with no ledger row is still an action, with the state `denied`.
> 2. **Reading** in `packages/database`: one `repeatable read, read only` transaction, a few aggregate reads per page and
>    never one per row. Logical actions are the union of the `logical_action_id`s of ledger, consents and audit of the
>    same company.
> 3. **API** under `OwnerSessionGuard`, with the company taken from the session:
>    - `GET /actions`:
>      - filters for state, operation, agent, level, read or effect, and period;
>      - the common list rule;
>      - uncertain ones first, then the most recent.
>    - `GET /actions/{id}`:
>      - `{id}` is the URL-encoded logical action;
>      - shape checked, at most 200 characters;
>      - invalid or another company's ⇒ 404.
>    - `POST /actions/{id}/reconcile`:
>      - the body is `{}`;
>      - it goes through the existing reconciliation's `requestVerification` and answers 202;
>      - no ledger row ⇒ 409 `ACTION_NOT_EXECUTED`;
>      - row not uncertain ⇒ 409 `RECONCILIATION_NOT_UNCERTAIN`;
>      - verification already queued or running ⇒ 409 `RECONCILIATION_VERIFICATION_PENDING`;
>      - no new execution, no new key;
>      - allowed during the emergency stop too, like today's verification.
>
>    Schemas in `packages/contracts/src/actions.ts`.
> 4. **Interface**: tenth Settings tab, «Azioni».
>    - `/impostazioni/azioni`:
>      - list with uncertain ones on top and highlighted;
>      - filters;
>      - state in words;
>      - operation, agent, level and when.
>    - `/impostazioni/azioni/{id}`:
>      - summary;
>      - history in words;
>      - the exact payload as plain text, with the hash copyable;
>      - links to the consent, the ledger row, the email or the instalment when the logical action points to them;
>      - «Verifica presso il fornitore» with its explanation, active only for an uncertain outcome, with confirmation;
>      - the reason when it is not available.
>    - A row in the `/impostazioni` summary.
>    - Demos in `/anteprima-stile`, also checked at 375 px.
> 5. **Tests**:
>    - the composition for every state;
>    - a denied action with no row;
>    - verification started only once, even with two concurrent requests;
>    - another company ⇒ 404;
>    - no provider call from the `GET`.

## Outline

- **0:00 – 1:00** What a logical action is and why the owner wants to see it as a single story.
- **1:00 – 2:30** Three sources, one rule: audit, consent and ledger row, composed on read and never stored.
- **2:30 – 4:00** Sixteen closed states, from the denied action with no row to the manually closed one, and the «no
  outcome» state stated instead of guessed.
- **4:00 – 5:30** The read: one transaction, a few aggregate reads per page, uncertain ones on top.
- **5:30 – 7:00** Verification from the action: the existing path, no new execution, the three 409s.
- **7:00 – 8:30** The tenth Settings tab: list, page, payload as text, links.
- **8:30 – 10:00** Why `POST /actions` waits for D04, the tests and the demo at 375 px.

## Full script

Until now each piece of action governance had its own page: the audit with the Governor's decisions, the approvals, the
action ledger with reconciliation. But an agent's action crosses all three, and to understand what happened to a single
email or a single instalment the owner had to jump from page to page. The baseline calls this unit a «logical action»: an
identifier that stays the same from request to outcome. Today we make it visible.

The first choice is where the rule lives. A pure function, `composeAction`, takes the audit events with that identifier,
the consent if there is one, and the ledger row, which is at most one per logical action: a unique index says so, and a
test checks it. Out come the state, the level, the operation with «read» or «effect», the agent, the resource, the
payload hash and the history in time order. The same function serves list and page, and nothing is stored: the state is
recomputed from the facts on every read.

There are sixteen closed states. An action denied by the Governor has no ledger row, but it is still an action: «denied».
Then awaiting consent, approved and not yet executed, rejected, expired, revoked, queued, running, completed, failed,
uncertain, being verified, cancelled, closed by hand. And a sixteenth we hope never to see: events with no recognisable
outcome. Instead of guessing, the page says so.

The read lives in the database package: one read-only transaction, the union of the identifiers of ledger, consents and
audit of the same company, and a few aggregate reads per page, never one per row. Uncertain actions go on top, because
they are the ones the owner has to clear up.

From the page the owner starts the verification of an uncertain outcome. We did not write a new path: it goes through
the verification the ledger already had, with its queue and its rules. No new execution, no new key. Three clear
conflict answers: the action never reached the ledger, the outcome is not uncertain, a verification is already running.
And it works during the emergency stop too, because verifying is not acting.

In the interface there is the tenth Settings tab, «Azioni»: a list with filters, the state in words, and the page with the
summary, the history, the exact payload as plain text with the hash to copy, and links to the consent, the ledger row,
the email or the instalment.

One thing is missing, on purpose: `POST /actions`, an agent registering an action itself. That needs machine-to-machine
authentication for agents, tied to the choice of secret manager, D04, still open. The owner decided to wait, and it is
written in the decision log. The tests cover every state, the denied action with no row, verification started only once
even with two concurrent requests, another company, and the fact that a read never calls a provider; the demos are
checked on the phone too.
