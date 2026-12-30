# Episode 112 — The request that never left

Expected length: about 10 minutes.

## Goal

By the end of the episode the Tool Gateway tells apart, from the cause of a network error, a request that never left the
computer (host name not found, connection refused, network or host unreachable, connection not established in time) from
one that left and got no answer. The first is a certain outcome, "did not happen", and can be retried with a new logical
action; the second stays uncertain, is never sent again, and is closed only by reconciliation with evidence.

## Optimized prompts

### Prompt 1 — Request never sent

Source: real database read on 30/12/2026. On 29/12/2026, four minutes after the worker started, the Telegram notice about
two refused connections ended `UNKNOWN` with `TIMEOUT` and has to be closed by hand (Telegram has no verification). Today
every network error on a write counts as uncertain, even when the request certainly never left. Chosen by the owner the
same day. Baseline sections 13, 15 and 24, rules 3, 4, 5 and 10.

```text
The providers that write (Telegram `telegram/provider.ts`, Gmail send `gmail/send-provider.ts`, Fatture in Cloud write
`fatture-in-cloud/write-provider.ts`, calendar writes `google-calendar/provider.ts`) turn every `fetch` exception into
`ProviderError('NETWORK' | 'TIMEOUT', …, certain: false)`: the Gateway puts the row in `UNKNOWN`, blocks retries and asks for
reconciliation, even when the request never left the computer.

With deterministic code:
- one single pure rule that, from the `cause` chain and `AggregateError.errors` (like `databaseUnavailableCode`), says
  whether the request certainly did NOT leave: name resolution failed (`ENOTFOUND`, `EAI_AGAIN`), connection refused or
  unreachable (`ECONNREFUSED`, `EHOSTUNREACH`, `ENETUNREACH`, `EADDRNOTAVAIL`), connection not established in time
  (`UND_ERR_CONNECT_TIMEOUT`); for an `AggregateError` only if ALL its errors are of this kind; everything else
  (`ECONNRESET`, `EPIPE`, `UND_ERR_SOCKET`, our own timeout, interrupted response, unknown code) stays uncertain; a closed
  list with a test that fails if a new code is not classified;
- a new code, `NOT_SENT`, with `certain: true` in the four writing providers and in the reads too; the message says in words
  that the request did not leave, with no address or token; the Gateway closes it `FAILED` like every certain error, L2
  consent not consumed as for the other certain errors before the effect (check what happens today and say so);
- our own timeout: whether it fired before the connection was established can be known only if `fetch` says so; do not
  infer it from timings; it stays uncertain unless a certain cause is present;
- reactions: Telegram retries `NOT_SENT` with a new message like `RATE_LIMITED` (short proposed wait, at most 3 attempts,
  never "to reconfigure"); Gmail send and the Fatture in Cloud write show "did not happen, can be retried" and leave it to
  the owner to prepare a new action as today for the other certain errors; the calendar retries on the next round;
  `NOT_SENT` is neutral for connection health and does not open failure notices unless it repeats;
- reconciliation and rows already `UNKNOWN` do not change: never reread an old outcome with the new rule.

Deterministic tests with fake `fetch` throwing Node's real errors (`TypeError('fetch failed')` with a coded `cause`, mixed
`AggregateError`s): `NOT_SENT` certain only in the listed cases, uncertain in all the others; Gateway `FAILED` and no
`UNKNOWN`; Telegram retries with a new action and stops at the third; no sensitive data in messages. Interface: labels in
words for the new code in the ledger, actions and notifications.
```

## Outline

- 0:00 — The real case of 29/12: a Telegram notice "uncertain outcome" four minutes after the worker started.
- 1:15 — Why an uncertain outcome costs: no new attempts, reconciliation with evidence, and Telegram has no verification.
- 2:30 — The right question: did the request leave or not?
- 3:30 — The pure rule: the cause of the error, the two lists and the unknown code that counts as uncertain.
- 5:00 — The hard case: IPv6 and IPv4 tried together, and our own timeout that stays uncertain.
- 6:15 — The new code `NOT_SENT` in the providers, with messages without address or token.
- 7:15 — The reactions: Telegram retries with a new message, the calendar retries on the next round, the email consent.
- 8:30 — Migration 0086 and the tests with Node's real errors.
- 9:15 — What stays uncertain, and why that is fine.

## Full script

On 29 December the worker started again after a few days off. Four minutes later it tried to send me a Telegram notice:
two Google connections were refusing their credentials. Telegram did not answer within ten seconds, and the system did what
we taught it: it marked the send as an uncertain outcome.

An uncertain outcome is not a detail. Under rule four, an uncertain ledger row blocks automatic retries, and the only way
out is a reconciliation with evidence. For Telegram there is not even a check with the provider: the bot cannot read back
the messages it sent. So it is up to me to open the ledger, check my phone and close the row by hand.

In that case it was right: a timeout after the request left does not say whether the message arrived. But looking at the
code I saw the same happened when the request never left at all: host name not found, connection refused, no network. In
those cases there is no doubt: not a single byte left the computer, so no effect happened.

Today's episode teaches the system that difference, with a pure rule. When `fetch` fails, Node does not put a code on top
of the error: it gives a `TypeError` with a cause, and the cause can have a cause of its own, or be an `AggregateError`
holding several errors. The rule walks the whole chain, as we already did for the unreachable database.

There are two closed lists. The first holds the codes saying the connection never opened: name resolution failed,
connection refused, network or host unreachable, address not available, connection not established in time. The second
holds the known codes that leave doubt: connection closed halfway, interrupted write, response wait expired. Every code we
do not know counts as uncertain, and a test checks that each code is in only one list. The rule is certain only if it finds
at least one code from the first list and nothing else.

The most interesting case is IPv6 and IPv4. Node tries both addresses, and if both fail it returns an `AggregateError`. We
say "never sent" only if all attempts say so: one attempt with the connection closed halfway is enough to leave doubt. And
our own timeout? It stays uncertain. We do not know whether it fired before or after the connection opened, and we do not
infer it from timings: only the real cause decides, if `fetch` carries one.

When the rule says "never sent", the providers that write, that is Telegram, Gmail send, the Fatture in Cloud write and the
calendar, answer with a new code, `NOT_SENT`, marked as certain. The message says in words that the request did not leave,
and never contains an address, host or token: the tests prove it with a fake token inside the cause. The Tool Gateway does
not change: it already closed a certain error as failed, with no uncertain outcome.

Then the reactions. Telegram treats `NOT_SENT` like a rate limit: it retries with a new message, that is a new logical
action, after sixty seconds, at most three times, and never says the bot must be reconfigured. The calendar stops at the
first `NOT_SENT`: without a network all the other writes would fail the same way and fill the ledger. The deadline goes back
to "to write" and the next round retries. For connection health `NOT_SENT` is neutral, because it says nothing about
credentials, and scheduled reads retry it like any passing error.

One thing to know about sending email with consent: the consent is consumed when the action is reserved in the ledger,
that is before the call. If the send turns out never to have left, the consent stays used, as already happens with the
other certain errors. To try again you prepare a new email, with a new consent. We did not change that: one consent is for
one action.

The database needs a small migration, 0086: the outcome codes of imports, mail reads and calendar syncs have a closed list,
and now include `NOT_SENT`. No new table, no data rewritten. Rows already uncertain stay as they are: we never reread an
old outcome with a new rule.

The tests use errors built like Node's real ones: the `TypeError` with a coded cause, the two-address `AggregateError`, the
mixed cases, the abort with and without a certain cause. On PostgreSQL we check that the ledger row is failed and never
uncertain, that Telegram retries and stops at the third attempt, and that the calendar retries with a new action.

What must stay uncertain stays uncertain: a timeout, an interrupted connection, a code we do not know. The case of 29
December, a timeout after ten seconds, would still be uncertain today, and that is fine. But the next time the Mac wakes up
without a network, the system will be able to say for certain that nothing left, and will try again on its own.
