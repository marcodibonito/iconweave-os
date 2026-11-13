# Episode 3 — The owner's sign-in

Planned length: about 10 minutes.

## Goal

By the end of the episode only the owner can get in: sign-in requires two factors, sessions live on the server and
the API really uses the database.

## Optimized prompts

### Prompt 1 — Connect the applications to the database and build the sign-in

Origin: task derived from `docs/progetto-baseline-v3.2.md` (sections 12 and 24) and from `docs/DECISIONI.md`
("Ripartenza e stack"), after the owner's go-ahead. Run by an agent on the Opus 5.5 model; analysis and design
decisions were made beforehand and are stated in the prompt.

```text
Build the owner's two-factor sign-in and connect API and worker to the database.

Context: three minimal applications (NestJS 12 API, worker, Next.js 16 interface) and the `packages/database`
package with 18 tables. No application uses the database yet. Read `CLAUDE.md` before starting.

Decisions already made, not to be reopened:
- Two factors, always: a secret owner token and a six-digit TOTP code from an authenticator app.
- Server-side sessions: the cookie holds a random token, the database only holds its fingerprint. The first factor
  opens a pending session (10 minutes) that authorizes nothing; the code activates it for 12 hours and changes the
  token.
- Each code is valid once. Five errors lock the session; ten errors in fifteen minutes stop every sign-in.
- If the secrets are not configured, sign-in is closed, not open.
- The interface holds no logic: it asks the API.

What to do:
1. Make `packages/database` usable by API and worker.
2. Add, with a migration, the tables the sessions need, with tests on the constraints.
3. In the API: sign-in, code verification, sign-out, session status, and a reusable guard for the restricted
   routes. Validate requests with Zod schemas.
4. In the interface: a two-step sign-in page, redirection of whoever is not signed in, sign-out.
5. A command that generates the secrets in the owner's terminal and writes them to `.env`.

Constraints:
- No secrets in the repository, in the logs or in command output. Tests use secrets generated on the spot.
- Do not run the command that generates the real secrets: the owner will.
- Tests written before the code. The sign-in tests run on real PostgreSQL.

Verification: typecheck, build, tests and database tests; then try the whole path with API and interface running.
Report the real outcome of every command and every choice you had to make on your own.

Expected result: without both factors nobody gets in; with both factors you get in, stay in and sign out.
```

### Prompt 2 — Fix after the owner's first try

Origin: error seen by the owner when starting the interface (sign-in page failing with a 500). Run by an agent on the
Opus 5.5 model.

```text
Fix two defects that surfaced on the first real try of the interface.

What happened: `pnpm dev:web` started on port 3002 because 3000 was in use; the `/login` page answered 500 with
"fetch failed". The API was not running and port 3001, the default, is used by another program that closes the
connection.

Defects:
1. The interface does not read the root `.env` file, unlike API and worker: `API_URL` and `PORT` set there have no
   effect.
2. If the API is unreachable, pages fail with a 500 instead of saying so.

What to do:
1. Make the interface read the root `.env`, in development and when started in production.
2. When the API does not answer, `/login` and the home page show a clear message in Italian ("service unreachable")
   and no page fails with a 500. Whoever is not signed in must never see restricted content.
3. Add a test for each defect, seen failing before the fix.

Constraints: do not read or print the secret values in `.env`; do not close the programs using ports 3000 and 3001;
do not change the sign-in logic.

Verification: typecheck, build, tests and database tests; then start the interface alone, without the API, and show
that `/login` answers without a 500.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–1:00 | The database from episode 2, open to anyone | Today we decide who may get in |
| 1:00–2:30 | Two roles: who decides and who writes the code | One model for analysis, an agent for programming |
| 2:30–4:30 | The prompt: the "decisions already made" part | Security choices are not delegated |
| 4:30–6:00 | The session tables and the sign-in page | Two factors, pending session, active session |
| 6:00–7:30 | The full path, from outside to inside and out again | Without both factors nobody gets in |
| 7:30–8:30 | The agent's choice about the sign-in lockout | An agent may correct a decision, if it says so |
| 8:30–9:30 | The review: checks re-run and defects introduced on purpose | Do not take its word for it |
| 9:30–10:00 | Recap and preview of episode 4 | Foundations done: customers and CRM come next |

## Full script

**Opening (0:00–1:00)**

Welcome back. In the last episode we created the database with the accounting and customer tables. There is a
problem: anyone who reaches the application could read them. Today we build the owner's sign-in, and we do it in a
new way.

**Two roles (1:00–2:30)**

From this episode on, the work is split in two. One model does the analysis: it reads the documents, makes the design
decisions and writes the prompt. An agent, on a different model, writes the code and the tests. Then the first one
checks what the second one delivered.

It is the same split you find in a team: someone designs, someone builds, someone reviews. And the same rule holds:
nobody approves their own work alone.

**The decisions already made (2:30–4:30)**

Look at the prompt. The longest part is not "what to do": it is "decisions already made, not to be reopened".

Two factors, always: a secret token and a code from the authenticator app. Server-side sessions: the cookie holds a
random value, the database only its fingerprint. The first factor opens a pending session that authorizes nothing.
Each code is valid once. Five errors lock the session, ten stop every sign-in. And if the secrets are not configured,
sign-in is closed, not open.

Why do I write them myself? Because on security an agent left free picks the most common road, not necessarily the
right one for you. You make the decisions first, and the agent builds them.

There is also an important constraint: the agent writes the command that generates the real secrets but does not run
it. I run it, in my own terminal. The secrets never pass through the conversation.

**What was built (4:30–6:00)**

Here is the result. A new migration adds three tables: the sessions, the last code used and the error log. The API
has four routes: sign-in, code verification, sign-out and session status. And there is a reusable guard: from today,
applying it to a route is enough to reserve it for the owner.

The interface has a two-step sign-in page. It decides nothing: it asks the API.

**The full path (6:00–7:30)**

Let us try it. With no session, the restricted page answers "unauthorized". I enter the token: the session is
pending, and the restricted page still answers "unauthorized". That is the point: half a sign-in is worth nothing.

I enter the code: now the session is active and the value in the cookie has changed. The page shows my name. I sign
out: the session is revoked on the server, and even keeping the old cookie there is no way back in.

**A choice by the agent (7:30–8:30)**

In its report the agent flags a choice it made on its own. I had written: ten errors stop every sign-in. It counted
only wrong codes, not wrong tokens. The reason: otherwise anyone, with ten random requests, could lock the owner out.
It is right, and it said so instead of doing it silently. That is the behavior I want: deviating is allowed, hiding
it is not.

**The review (8:30–9:30)**

The agent says everything works. That is not enough. I re-ran the checks myself: type check, build, forty-one tests
without a database and fifty-five on the real database. I read the sign-in service line by line.

There is a detail I like: to check that the tests are really useful, the agent introduced two defects on purpose. It
removed the check on an already used code: one test failed. It removed the change of the cookie value: four failed.
Then it put everything back. A test that never fails protects nothing.

**After the first real try (added)**

There is a follow-up worth telling. The owner started the interface on his own, and the sign-in page failed. All the
checks had passed, but they had been run with API and interface started together. Nobody had tried the interface
alone.

The second prompt describes what happened, not what one would like: which command, which error, which port. There
were two defects: the interface did not read the configuration file, and without the API it failed instead of saying
so. Now it shows "service unreachable".

A third point came up in review. To read the configuration, the interface loaded the whole file, secrets included.
They did not leak from there, but it did not need them. Now it reads only two values: the port and the API address.
Giving each part only what it needs is a rule that comes back throughout the project.

**Closing (9:30–10:00)**

The foundations are done: three applications, a database, a two-factor sign-in. In the next episode we start using
all of this: customers, suppliers and deals. See you soon.
