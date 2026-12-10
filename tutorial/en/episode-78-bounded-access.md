# Episode 78 — Bounded access, measured

Expected length: about 10 minutes.

## Goal

By the end of the episode the system measures whether the permissions granted to agents are bounded: no permission valid
on any resource or towards any recipient. A new gate evidence, "Bounded access", makes the Go/No-Go dossier's "Unbounded
access" stop condition measurable; until now it was "not measured". The permissions page shows which ones should be
narrowed.

## Optimized prompts

### Prompt 1 — Evidence of unbounded permissions and marks on the agents page

Origin: the baseline's "Unbounded access" stop condition, section 31, left "not measured" in episode 74; rules 5 and 12
(every external action through the Tool Gateway, capabilities per agent and operation, loosening only by a human);
section 28, G4 (delegations per capability); owner's choice of 9/12/2026, "Bounded access in the Go/No-Go".

> A policy capability (`packages/governor/src/policy.ts`) has `allowedResources` and `allowedRecipients`: `null` means
> "no constraint". Registry operations (`packages/core/src/operations.ts`) declare a `resourceField` and, when they send
> something to someone, a `recipientsField`. Today nothing measures how many active permissions are left unbounded.
>
> 1. **Pure rule** (core or governor, no database) on the policy in force. Only active capabilities count: not
>    suspended, not expired at the given instant, on an operation still in the registry.
>    - **Unbounded resource:** `allowedResources: null` on an operation that declares a `resourceField`.
>    - **Unbounded recipients:** `allowedRecipients: null` on an operation that declares a `recipientsField`.
>    - **Informational only**, never the cause of a negative outcome: capabilities without expiry; capabilities never
>      used in the last 30 days according to the audit of Governor decisions.
>
>    Each case carries agent, operation, maximum level and reason (closed codes). No LLM.
> 2. **System evidence `ACCESS_BOUNDED`** in gate G4, read from the policy in force inside the gate facts transaction.
>    - No active capability ⇒ not assessable.
>    - At least one unbounded ⇒ not met, `UNBOUNDED_RESOURCE` or `UNBOUNDED_RECIPIENTS`.
>    - Otherwise met.
>
>    Facts are counts only. The Go/No-Go "Unbounded access" stop condition is tied to it and is no longer "not
>    measured". Signed records stay readable, and a new code is an added evidence, not a changed one.
> 3. **Interface.** In `/impostazioni/agenti` every active unbounded permission has an "Unbounded" mark in the closed
>    row, with the explanation inside and a link to the command that narrows it. The informational cases get a neutral
>    mark. A summary at the top counts the permissions to narrow, and the evidence links to the page.
>
>    Narrowing stays an owner's policy change (`POST /policy/changes`, a restriction). The page changes nothing on its
>    own; if a command to set resources or recipients is missing, say so in the report instead of inventing it. Demo in
>    `/anteprima-stile`, checked at 375 px.
> 4. **Tests**: pure tests with every case:
>    - suspended, expired at the instant, operation removed from the registry;
>    - operation without a resource field;
>    - empty list (which admits nothing, so it is bounded);
>    - `null` recipients on an operation without recipients.
>
>    Then the evidence with its outcomes on real PostgreSQL, and no verdict words in the texts. No migration, no
>    external service.

## Outline

- **0:00 – 1:30** The last "not measured" stop condition the system can measure.
- **1:30 – 3:30** What "unbounded" means: `null` versus a list, resource and recipients.
- **3:30 – 5:00** Active permissions only, and two pieces of information that fail nothing.
- **5:00 – 7:00** The "Bounded access" evidence in gate G4 and the Go/No-Go stop condition.
- **7:00 – 10:00** The permissions page: the mark, the explanation, and how to narrow without loosening.

## Full script

The Go/No-Go dossier lists the baseline's stop conditions. The system measures some of them; others stay "not measured",
and it says so. One of these was "Unbounded access". Today we make it measurable, at least for the part the system really
knows: the permissions the owner grants to agents.

Every permission in the versioned policy is a capability: an agent, an operation, a maximum level, a cost cap, an
expiry. And two lists: allowed resources and allowed recipients. There is an important subtlety here. An empty list
admits nothing. A missing list, `null`, means "no constraint": any mailbox, any calendar, any recipient. And that is
exactly what we call unbounded access.

But not every operation has a resource or recipients. The operations registry declares it: reading mail has the mailbox
field, sending email also has the recipients field. So the rule looks at two cases only: a permission without a resource
list on an operation that has a resource, and a permission without a recipient list on an operation that sends something
to someone. A permission on an operation without recipients is not "unbounded" just because that list is missing.

Only active permissions count: not suspended, not expired at that instant, and on an operation that still exists in the
registry. A suspended permission opens no door, and we do not count it. Then there are two pieces of information we show
but that decide nothing: permissions without an expiry, and those the Governor never allowed in the last thirty days,
that is, never used. They are good questions to ask, not defects.

With the rule comes the "Bounded access" evidence, in gate G4, the one about delegations per capability. If there is no
active permission it is not assessable. If even one is unbounded, it is not met, with the reason: resource or
recipients. Otherwise it is met. The facts are counts only, read in the same transaction as the other gate facts, from
the latest policy version. And the dossier's stop condition is tied to this evidence: it is no longer "not measured".
For records already signed it is an evidence added later, not a change.

The last part is the agents' permissions page. At the top a summary says how many permissions should be narrowed. Every
unbounded permission carries a red mark already in the closed row; inside there is the explanation and how to narrow
it. And here an honest choice: there is no dedicated command to narrow a list, and we did not invent one. You narrow by
granting the same permission again with the resources or recipients listed, and the policy classifies it as a
restriction. But careful: if in doing so you remove the expiry or raise the level, it becomes a loosening, and the page
says so. Or you suspend or revoke. The page changes nothing on its own: the owner decides.
