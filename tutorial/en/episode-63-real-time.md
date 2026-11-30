# Episode 63 — Real-time updates

Expected length: about 10 minutes.

## Goal

By the end of the episode the dashboard no longer reloads pages at intervals: when something the owner cares about
changes in the database (a consent requested, a report finished, a task proposed by the CEO, an uncertain action, a mail
reading completed), the open page and the numbers on the icons update by themselves, without losing what is being typed
in a form. A small indicator in the header says whether the connection is live.

## Optimised prompts

### Prompt 1 — Domain events, SSE stream and pages that update themselves

Source: the architecture plan in `CLAUDE.md` («Domain events: append-only log in the database, published after commit and
sent to the browser in real time (proposal: `pg_notify` and SSE)»), baseline section 25 (supervision by exception, stuck
tasks and uncertain outcomes visible), continuation proposal of 30/11/2026.

The owner's choices of 30/11/2026:

- the pages that today reload every 4 seconds, the numbers on the icons and the Home update by themselves;
- the update is silent, with a status indicator in the header.

> The owner wants to see news as it happens, without reloading and without the dashboard polling the API every few
> seconds. Events are only «something changed here» signals: they carry no content, and the page reads the data from the
> API as always (the API stays the only source).
>
> 1. **Domain event log** (migration 0061).
>    - Append-only table `domain_events`: increasing identifier, `organization_id`, `topic` (closed set: `approvals`,
>      `reports`, `tasks`, `ledger`, `mail`, `imports`, `calendar`, `notifications`, `comparisons`, `company`,
>      `initiatives`), entity type, entity identifier, time. No text, name, amount or address.
>    - Events are written by database triggers on the tables that matter (consents, reports, tasks and proposals, action
>      ledger, notifications, import, mail and calendar runs, candidates and outbound emails, comparisons, emergency stop,
>      initiatives and journal), so every path, API or worker, produces them in the same transaction as the change.
>      High-volume tables (movements, invoices, instalments, deadlines) do not produce one event per row: the event of the
>      run that wrote them covers them.
>    - The same trigger calls `pg_notify` with only the event identifier: PostgreSQL delivers the notification only at
>      commit, so a rollback publishes nothing.
>    - No update or deletion of rows.
> 2. **Stream in the API.**
>    - `GET /api/v1/events/stream` (Server-Sent Events) under `OwnerSessionGuard`, company from the session.
>    - A single `LISTEN` per API process, with a dispatcher that forwards to each open stream only its company's events,
>      read from `domain_events` by identifier.
>    - Resume with `Last-Event-ID`: at most 500 missed events, only of the same company; beyond that, a `reset` event that
>      makes the whole page reload.
>    - When the database connection comes back the dispatcher recovers the missed events from the last identifier seen.
>    - Keep-alive comment every 25 seconds; session checked again periodically: expired or closed with «Esci» ⇒ the stream
>      closes. At most a few open streams per session, beyond that ⇒ 429.
>    - Database unreachable ⇒ 503 like every other address.
> 3. **Interface.**
>    - Forward-only route `app/eventi/route.ts` (GET only, cookie forwarded, no cache, no domain logic), like the PDF
>      routes.
>    - A single `EventSource` per browser tab, opened by the reserved pages' shell.
>    - Every page declares the topics it cares about; the shell adds those of the numbers on the icons. When a relevant
>      event arrives the page reads itself again (`router.refresh`) with a short delay that groups several events.
>    - If the owner is typing in a form, the update waits until they are done.
>    - Indicator in the header: «In tempo reale», «Novità in attesa» while typing, «Collegamento interrotto: aggiorno ogni
>      30 secondi» with interval reloading as a fallback.
>    - `AutoRefresh` stays only as a fallback; the pages using it move to topics.
> 4. **Tests:** event in the same transaction and no event after a rollback, no event from another company, resume with
>    `Last-Event-ID` and `reset`, stream without a session 401, closing on logout, waiting while typing, indicator and
>    interval fallback; demos in `/anteprima-stile`, also at 375 px.
>
> No personal data in events, logs or the browser beyond what the page already shows. No new Telegram notification.

## Outline

- **0:00 – 1:00** From reloading every 4 seconds to events: why the dashboard must notice news by itself.
- **1:00 – 3:00** The `domain_events` log: a signal with no content, written by triggers in the same transaction, `pg_notify`
  that fires only at commit; which tables yes and which no.
- **3:00 – 5:00** The stream in the API: one listener per process, only the company's own events, resume with
  `Last-Event-ID` and `reset`, session checked again, stream cap.
- **5:00 – 7:00** The browser: the forward-only route, one `EventSource` per tab, the topics of pages and icon numbers,
  grouping.
- **7:00 – 8:30** Do not disturb the one typing: «Novità in attesa», and the indicator with the 30-second fallback.
- **8:30 – 10:00** Tests, the demo at 375 px and the open points: event retention and commit order.

## Full script

Until today the pages following something in progress, an import, a report, a mail reading, reloaded themselves every
four seconds. It works, but it is wasteful, and the other pages noticed nothing: the number of approvals on the icon stayed
still until you changed page. Today the dashboard learns to notice news as it happens.

The heart is a new table, `domain_events`. An event is only a signal: in which area something changed, what kind of object,
its identifier and the time. No text, no name, no amount. It is not written by the API or the worker, but by a database
trigger on eighteen tables: consents, reports, tasks, the action ledger, mail, imports, calendar, notifications, comparisons,
the emergency stop, initiatives. So every path produces it, in the same transaction as the change. And if the row does not
really change, no event. The same trigger calls `pg_notify` with only the event number, and here is the important detail:
PostgreSQL delivers the notification only at commit. If the transaction rolls back, nobody will ever know. Tables that fill
up with thousands of rows, movements, invoices, instalments, have no trigger: the event of the import that wrote them covers
them.

In the API there is a single listener per process. When a number arrives, the dispatcher reads the event and sends it only to
the browsers of the same company, with Server-Sent Events. If the browser drops and reconnects, it says from which event to
resume: up to five hundred are recovered, beyond that a «reset» arrives and the page reloads in full. The session is checked
again every minute: after «Esci» the stream closes. And one session cannot open more than six.

The browser does not talk to the API directly: it goes through a Next.js route that only forwards, like the PDF ones. Each tab
opens a single connection. Each page declares the topics it cares about, the shell adds those of the numbers on the icons,
and when a relevant event arrives the page reads itself again, waiting a moment to group several events together.

There is a rule of good manners: if the owner is typing in a form, the page does not update under their fingers. The indicator
in the header switches to «Novità in attesa», and it updates when they are done, or when they click it. If instead the
connection drops, the indicator says so and the page goes back to reloading every thirty seconds, until the stream comes back.

The tests cover the event in the same transaction, the rollback that publishes nothing, the other company that sees nothing,
resume and reset, closing on logout, the stream cap. Two points remain open: the event table grows and will need a retention
rule, and identifiers may reach the commit out of order, a case that is mitigated but not ruled out.
