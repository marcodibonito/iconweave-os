# Episode 82 — The commercial chain

Expected length: about 10 minutes.

## Goal

By the end of the episode the owner, from an opportunity's page, starts the commercial chain with one click: lead
qualification, offer draft, CTO estimate, CFO review and CEO assessment run in sequence on their own, within a spending cap
chosen for that chain. The chain stops at a draft offer ready for consent: sending is still the owner's click and the usual
L2 consent. Every step stops with its reason, never an automatic retry.

## Optimized prompts

### Prompt 1 — The chain in the database, the worker and the API

Source: baseline, section 17 (UC 01: "CMO qualifies, CTO estimates, CFO margin, versioned offer, CEO assesses"); rules 1,
2, 3, 6, 7, 10 and 11; the owner's choice of 11/12/2026, "Automatic commercial chain"; built on the tasks of episodes
34–42.

> Today the five UC 01 steps exist, but the owner requests them one at a time and creates the version from the CMO's
> draft by hand. The chain lines them up on the reports path, without changing who decides.
>
> 1. **One chain per opportunity** (new table, append-only outcomes): opportunity, who started it, a spending cap in euros
>    chosen by the owner, state (`running`, `ready_for_consent`, `stopped`, `cancelled`), current step, stop reason as
>    closed codes, the offer version produced, timestamps. At most one running chain per opportunity. Finished rows
>    immutable, no deletion.
> 2. **Steps in fixed order**: `cmo.lead_qualification` (only if the opportunity has a lead without a valid completed
>    qualification), `cmo.offer_draft`, creation of the draft version, `cto.offer_estimate`, `cfo.offer_review`,
>    `ceo.offer_assessment`. Each step is a report on the usual path (`requestAgentReport`, `agent-report` queue,
>    preflight, `ModelGateway`, overall spending cap), linked to the chain; the next step is queued in the same
>    transaction that completes the previous one (`onCompleted`).
> 3. **The code creates the draft version**, only from a completed CMO draft with checks passed and items still active in
>    the currency: the same rule as "Create the version from the draft", moved into a shared module used by the interface
>    and the chain. Amounts, VAT and discounts from the catalogue, discount 0. The version stays `draft`.
> 4. **Stop, never retry**: a denied or failed step or one with serious errors; margin not computable (internal cost
>    missing, items without kind or VAT rate); opportunity closed; emergency stop; the chain's cap: before each step its
>    maximum cost must fit in what is left (charged plus reserved for the steps done). The owner can cancel at any time; a
>    report already started finishes, but the next does not start.
> 5. **No sending**: the chain ends in `ready_for_consent` and creates no email and no consent request.
> 6. **API**: start with a preview (steps that will run, maximum cost per step and in total, blockers), start with the cap
>    and confirmed cost (409 if the cost changed), list and detail, cancellation with a reason. Domain events on the
>    `reports` topic. Tests cover order, stops, the cap, cancellation mid-run and the check that no email or consent is
>    created.
>
> No proposed cap value applied on its own; model text never goes to Telegram.

### Prompt 2 — The chain's pages

Source: Prompt 1; rules 3 and 11.

> 1. **Opportunity page**: a "Commercial chain" section with "Prepare the offer for consent". Preview of the steps with
>    model, region and maximum cost, a cap written by the owner, a confirmation that repeats steps, cost and the fact that
>    nothing goes to the customer. Disabled with the reason and links (models, spending, internal cost, catalogue).
> 2. **Progress** with live updates: one step per row with its state in words and a link to the report; a stop with its
>    reason and what to do; "Cancel the chain" with a reason and confirmation; when ready, a link to "Prepare the send" for
>    the version.
> 3. **List of chains** with pages, a row in the Home "To look at" for chains that are ready or stopped, a demo in
>    `/anteprima-stile`.

## Outline

- **0:00 – 1:30** Five agents, five clicks: why the commercial use case needs to run in sequence.
- **1:30 – 3:00** Starting the chain: preview, maximum cost, a cap written by the owner.
- **3:00 – 5:00** The steps: qualification, draft, version written by the code, estimate, review, assessment.
- **5:00 – 6:30** The cap checked three times, and an error code instead of a sentence.
- **6:30 – 8:30** Stopping well: stops with a reason, cancellation, a step that cannot move on.
- **8:30 – 10:00** The end: a draft offer ready for consent, and nothing that leaves on its own.

## Full script

In the last episodes we built the commercial use case one piece at a time. The CMO qualifies the lead and drafts the offer.
The CTO estimates the days. The CFO gives a view on the margin. The CEO assesses. It works, but the owner has to request
each step, wait, and create the offer version by hand. Today we line the steps up.

On an opportunity's page there is a button: "Prepare the offer for consent". Before starting, the page shows which steps
the agents will take, with which model and the most each can cost. If the lead is already qualified, that step is skipped
and the page says so. Then the owner writes a spending cap for this chain. No value is proposed: the owner chooses it. The
confirmation repeats everything, and says one important thing: nothing goes to the customer.

The chain uses the same path as every report. When a step finishes, the next one is queued in the same transaction. After
the CMO's draft there is a step with no model: the code creates the draft offer version. It uses the same rule as the
button the owner used to press by hand, now moved to a shared place. The model chooses items and quantities; prices, VAT
and the total come from the catalogue.

The chain's cap is checked three times. Before queuing each step, the code checks that the maximum cost fits in what is
left. Then the model gateway checks it, before every call. And finally the database, with a trigger. When the database
refuses, it does so with an error code of its own, not with a sentence: if someone rewrites the message tomorrow, the check
keeps working.

Stopping well matters as much as starting. If a step is denied, fails or has serious errors in its checks, the chain stops
with its reason. It stops if the internal cost is missing and the margin cannot be computed, if the opportunity is closed,
if the emergency stop is on, or if the next step does not fit in the cap. It never retries on its own. The owner can cancel
it at any time: a step already started finishes, the next one does not start.

There was a subtler case. If the database fails just as the chain queues the next step, the report that had just been
completed, and already paid for, used to be lost too. Now the advance is isolated: the report stays, and the chain stops
with a clear reason.

At the end there is a draft offer, with the estimate, the review and the assessment, ready for consent. No email, no
consent request, no state changed. The last step stays with the owner: "Prepare the send", and the usual consent.
