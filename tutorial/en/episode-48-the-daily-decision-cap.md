# Episode 48 — The daily decision cap

Expected length: about 10 minutes.

## Goal

By the end of the episode the owner receives no more than a set number of approval requests per day. Five is the
proposed value, still to be confirmed. Extra requests are not lost and never become approved on their own: they wait in
a queue and arrive on the following days, in the order they were created. The owner can still look at one straight away
if they want. Only the owner changes the cap, with a new policy version.

## Optimised prompts

### Prompt 1 — Daily cap on approval requests

Source: owner request of 21/11/2026 («Ok, continuiamo», chose «Daily decision cap»).
References:
- rule 6 of CLAUDE.md: 5 ordinary decisions per day, a proposed parameter that is applied as a cap anyway;
- baseline, section «Proposed initial constraints»: the limit does not suppress incidents, critical deadlines or urgent
  revocations; excess requests stay queued with an owner and a deadline and never become approved automatically;
- `docs/DECISIONI.md`, D11: the numbers are proposed and still to be approved;
- the status in CLAUDE.md: «`POST /actions` and the daily decision cap are missing».

Rules 1, 3, 6, 10 and 12 apply. The detailed design was written by the assistant. Run by an agent using the Opus 5.5
model.

```text
Apply the daily cap on approval requests submitted to the owner. No real calls.

1. The cap lives in the versioned policy, proposed value 5. A policy that does not state it uses 5.
   - Raising it is a relaxation: owner only, with a reason.
   - Lowering it is a restriction.
   - The calculation is pure, deterministic code in the Governor, with tests.
2. When an approval request (L2) is created, the code decides whether to present it today, in the Rome time zone, or
   queue it. The decision is taken under a per-company lock, so two simultaneous requests cannot exceed the cap.
   - A queued request is not approved and does not expire.
   - A periodic check presents queued requests on the following days, in arrival order, up to the cap.
   - The Telegram «approval pending» alert fires only when the request is presented.
   - Urgent operations (incidents, critical deadlines, revocations) do not count towards the cap. Today no operation in
     the registry is urgent: the classification stays in code.
3. The owner can look at a queued request straight away. It is an explicit choice of theirs: it presents the request
   over the cap and stays in the audit. A decision on a request not yet presented is rejected with a clear code.
4. Interface:
   - `/approvazioni`: how many requests were presented today against the cap, and the queued ones with their expected
     day;
   - on the page of a queued request, «Look now» with a confirmation;
   - in Settings, the cap in use, labelled «proposed».

Check: typecheck, build, tests and PostgreSQL tests; test in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · Too many requests wear you out: the five-a-day rule.
- **1:00–3:00** · Where the cap lives: in the versioned policy. Only the owner decides to raise it.
- **3:00–5:00** · Presented today or queued: the count in the Rome time zone, under a lock.
- **5:00–7:00** · The queue: no automatic approval, presentation on later days, Telegram only on arrival.
- **7:00–9:30** · In the browser: today's count, the queue and «Look now».
- **9:30–10:00** · Fewer requests per day, none lost.

## Full script

Every approval request asks for the owner's attention. If too many arrive in one day, you end up approving without
reading. That is why the rule says: at most five ordinary decisions per day. Five is a proposed value, still to be
confirmed, but the system applies it anyway.

The cap lives in the policy, the versioned one that changes only from the dashboard. Lowering it is a restriction.
Raising it is a relaxation, and only the owner can do it, with a reason.

When an approval request is created, the code counts how many have already been presented today, in the Rome time zone.
If we are under the cap, it presents it. Otherwise it queues it. The count happens under a lock: two requests at the same
instant cannot exceed the limit together.

A queued request is not approved and does not expire. On the following days a periodic check presents them in arrival
order, up to the cap. The Telegram alert fires only when the request actually reaches the owner.

The owner stays free: to look at a queued request straight away, they press «Look now». The request is presented even
over the cap, and the choice is recorded. Urgent matters such as incidents, critical deadlines and revocations do not
count towards the cap. Today there is no urgent operation in the registry yet.

In the browser we see today's count, the queue with the expected day and the page of a queued request. Fewer requests per
day, and none lost.
