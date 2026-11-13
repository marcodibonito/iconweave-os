# Episode 3 — The owner's sign-in

Planned length: about 10 minutes. **In progress**: the outline and the full script are written when the work is done.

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

## Outline

To be written when the episode is complete.

## Full script

To be written when the episode is complete.
