# Episode 77 — Cleaning up test databases, with confirmation

Expected length: about 10 minutes.

## Goal

By the end of the episode an owner's command, `pnpm db:test-cleanup`, lists the throwaway databases left on the local
server after interrupted runs: PostgreSQL tests, load test, restore test and schema regeneration. It deletes them only
after a written confirmation and only if no one is using them. The real database is never touched.

## Optimized prompts

### Prompt 1 — Safe listing and confirmed deletion of throwaway databases

Origin: observation from episodes 73–76 (four empty `iconweave_test_*` databases left on the server after interrupted
runs, about 35 MB); CLAUDE.md, "Commands" (tests on throwaway databases) and rule 8 (no secret read from `.env`);
owner's choice of 9/12/2026, "Test database cleanup".

> Tests create throwaway databases and drop them at the end, but if the process is interrupted (Ctrl-C, crash, machine
> off) they stay on the server. Today that means `iconweave_test_<12 hex>` (`packages/database/src/testing.ts`),
> `iw_load_<16 hex>` (load test), `iw_restore_<16 hex>` (backup restore test) and the `iw_tmp_<hex>` used to
> regenerate the schema.
>
> 1. **Strict recognition.** Pure rule with only the exact, anchored, all-lowercase forms: `iconweave_test_` with 12
>    hex digits, `iw_load_` and `iw_restore_` with 16, `iw_tmp_` with 8–32. Any other name, `iconweave` included, is
>    never a candidate, and the database in the connection URL is excluded too. Tests with almost-right names
>    (uppercase, wrong lengths, prefixes in the middle, quotes).
> 2. **Command `pnpm db:test-cleanup`.** The URL comes from `TEST_DATABASE_URL` (the `postgres` service database, as
>    for `pnpm test:db`), never from `.env`, and only on a local server (localhost, 127.0.0.1, ::1); otherwise it
>    refuses. It shows name, size, open connections and, when the server provides it, the creation date; the password
>    stays masked.
>    - `--elenca` only prints, even without an interactive terminal.
>    - Without `--elenca`, deletion requires an interactive terminal (otherwise it exits with 1), then the summary and
>      "sì" typed in full.
>    - It drops one at a time with `drop database` without `force`: a database in use fails and stays, and the
>      command says so. Databases with open connections are skipped already in the listing.
>    - Outcome per name and total freed; exit code 1 if anything was not dropped.
> 3. **No domain changes.** No migration, no table, no API or page; no write to the real database; no audit. Only the
>    owner runs the command: developers use `--elenca` at most.
> 4. **Tests**: pure tests for recognition, URL masking and the local-server check. On real PostgreSQL, with databases
>    created on purpose:
>    - a candidate is dropped after "sì";
>    - nothing is dropped with any other answer;
>    - a database with an open connection is skipped;
>    - a non-candidate name is never touched;
>    - `--elenca` drops nothing.

## Outline

- **0:00 – 1:30** Four databases nobody uses: where they come from.
- **1:30 – 3:30** Recognizing only what is ours: four exact forms, everything else never.
- **3:30 – 5:30** Where the command connects: test URL, local server, never `.env`.
- **5:30 – 7:30** Listing and deleting: a typed "sì", one database at a time, no forcing.
- **7:30 – 10:00** The tests: databases created on purpose, one in use, one that must never be touched.

## Full script

Every PostgreSQL test in this project works on a throwaway database: it creates it at the start, applies all migrations,
works on it and drops it at the end. The load test and the backup restore test do the same. That works as long as the
test reaches the end. But if you interrupt it with Ctrl-C, if the process crashes, if you switch off the computer halfway,
the database stays there. On our server today there are four of them, about eight megabytes each, empty and forgotten.
They do no harm, but they pile up, and dropping them by hand with a hurried `drop database` is exactly the kind of move
that one day hits the wrong database.

So the first rule is: recognize only what is ours. A pure function, with no database, accepts four exact forms: the
test prefix with twelve hex digits, the load test and the restore with sixteen, the temporary databases used to
regenerate the schema with a narrow range of digits. The expressions are anchored from start to end and all lowercase.
The real database, `iconweave`, matches none of them; neither do `postgres`, the templates, a name with an uppercase
letter, a space, a semicolon or a trailing newline. And even if a name matched, the one the command is connected to is
excluded. The tests try thirty-two almost-right names: none gets through.

The second rule is about where the command connects. It never reads the `.env` file, where the secrets and the real
database's URL live. It only uses the test URL, the same one used to run the PostgreSQL tests, which points to the
`postgres` service database. And it only accepts a local server: localhost, 127.0.0.1 or ::1. If the URL points
elsewhere, the command refuses before connecting. The password, when shown, is always masked.

Then the command itself. With `--elenca` it only prints: for each database the name, which kind of test it comes from,
the size and how many connections it has open. The creation date is not there, and it says so: PostgreSQL does not keep
it in a readable way without a superuser, and we do not want any decision to depend on an uncertain date. Without
`--elenca` the command wants to delete, and then it requires an interactive terminal: run from a script or by an agent,
it exits right away with an error without touching anything. In the owner's terminal it shows the summary and waits for
a typed "sì". Any other answer deletes nothing.

Deletion is careful too. One database at a time, with the name safely quoted, and just before dropping it the command
checks the name and the connections again. The `drop database` is without the option that forces connections closed: if
a test is using the database at that moment, the drop fails and the database stays. Better one database too many than a
test broken halfway. At the end the command says, for each name, whether it was dropped, in use or already gone, and how
much space it freed; if anything is left, it exits with an error.

The tests work on databases created on purpose: valid candidates that vanish after "sì" and stay with "no" or an empty
answer, one kept busy by an open connection that gets skipped, and one with a similar name that is not ours, which never
appears in the list and which the command refuses to drop. No migration, no page, no write to the real database. The
four forgotten databases will be dropped by the owner, in his own terminal.
