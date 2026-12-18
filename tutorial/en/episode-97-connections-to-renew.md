# Episode 97 — The calendar that stood still for three weeks

Expected length: about 10 minutes.

## Goal

By the end of the episode, when an external service refuses the credentials, the Home page says which one, since when and what
to do; Telegram alerts once per fault instead of at every attempt, and says when the connection is back.

## Optimised prompts

### Prompt 1 — Connections to renew

Source: a fault seen in real use (ten calendar syncs failed out of ten from 25/11 to 14/12/2026, all `UNAUTHORIZED`, ten
Telegram alerts and no row on the Home page); baseline, sections 13, 22 and 24; rules 1, 3, 5, 8 and 9; the owner's choice of
18/12/2026, "Connections to renew".

> Google has been refusing the calendar permission for three weeks. Every attempt sends an alert identical to the last, the
> Home page is silent and nothing ties the ten errors to a single fault that only the owner can repair.
>
> 1. **One state per connection**: a pure rule over the runs already stored for calendar, mail and Fatture in Cloud, and over
>    the actions already in the ledger for sending email and writing to Fatture in Cloud. Every outcome code is classified
>    exhaustively: credentials refused (the owner repairs it), connection worked, or neutral (network, limits, worker stops).
>    To renew = the latest outcome that counts is a refusal; with since when, how many attempts and the last success. Nothing
>    stored, no test call to the service.
> 2. **One alert per fault**: a refused credential no longer produces an alert for every run, only one per series; when the
>    connection comes back, one that says so. Other errors alert as before. The morning digest counts the connections still to
>    renew. Fixed texts, counts only.
> 3. **Say it where people look**: a row in "To look at" on the Home page, the state in Settings and a band on the service's
>    page, with what is stopped, since when and the command to run in one's own terminal. Never secrets, never a button that
>    asks for them.
> 4. **The right cause**: messages state the causes Google documents for that permission. The permission of an external app
>    still "in testing" expires after 7 days; a password change only affects Gmail permissions.
> 5. Scheduled attempts go on: they cost nothing and are how the system notices the connection is back.

## Outline

- **0:00 – 1:30** Ten identical errors in the real data, and a silent Home page.
- **1:30 – 3:00** Ten errors or a single fault?
- **3:00 – 5:00** Refused, worked, neutral: what an outcome tells you.
- **5:00 – 6:30** One alert when it stops, one when it comes back.
- **6:30 – 8:00** Say what to do, not only what is broken.
- **8:00 – 9:00** The cause: read the documentation before writing it down.
- **9:00 – 10:00** Why we keep trying, and the limits.

## Full text

Before choosing what to build we always look at the real data. This time it said something uncomfortable. The deadlines
calendar has not been updated since the twenty-fifth of November. Ten syncs, ten refusals. Google no longer accepts the
permission we gave it.

The system knew. It sent ten alerts on Telegram, all the same. And precisely because they were the same, I stopped looking at
them. The Home page, meanwhile, said nothing.

Ten errors look like ten problems. Here there was one: a permission to renew. And only one person could do it, me. Trying again
was never going to repair it.

So the first thing is to tell outcomes apart. If the service says the credentials are not valid, that is a refusal. If the
operation succeeds, the connection works. Everything else is neutral: the network drops, the service is busy, the worker
restarts. A neutral outcome says nothing about the permission, so it neither opens a fault nor closes one. Every code must
belong to one of these groups, otherwise the program does not compile.

The rule is one line. The last outcome that says something is the one that counts. If it is a refusal, the connection needs
renewing, since the first refusal in the run.

The alerts come from here. One when the connection stops. One when it comes back. In between, silence, except for a line in the
morning digest while the problem remains. Other errors alert as before.

Then there is the Home page. It now has a row saying which connection is stopped and since when. It leads to a page explaining
what is not happening, how many times we tried, when it last worked and which commands to run. You run them in your own
terminal: the dashboard never asks for credentials and never shows them.

On the cause, we found a mistake of our own. The message said the password might have changed. Google's documentation says a
password change only matters for Gmail permissions. It also says something else: if the project is external and still in
testing, the permission lasts seven days. Ours dated from the fourteenth of November. The dates fit, but that is not proof, and
so the page calls it a possible cause.

Do we keep trying every day? Yes. A refused attempt costs nothing, and it is how the system finds out the permission has been
renewed. We make no test calls.

One limit remains. Sending email and writing to Fatture in Cloud only happen with my consent, so nothing tries them on its own.
After the renewal they still show as stopped until the first successful use. The page says so.
