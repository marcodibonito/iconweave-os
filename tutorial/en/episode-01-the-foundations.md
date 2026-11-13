# Episode 1 — The foundations: structure and applications

Planned length: about 10 minutes.

## Goal

By the end of the episode the project has its structure and three applications that start and talk to each other: the
interface in Next.js, the API in NestJS and the worker for background jobs.

## Optimized prompts

### Prompt 1 — The project skeleton

Origin: task derived from `docs/progetto-baseline-v3.2.md`, section 8. Status: done.

```text
Create the repository skeleton according to section 8 of the baseline, with no application yet.

Context: the chosen stack is TypeScript, with a Next.js frontend and a NestJS backend as separate applications, in a
single repository managed with pnpm workspaces.

What to do:
1. Create the root `package.json`, `pnpm-workspace.yaml` and a strict `tsconfig.base.json`.
2. Create the empty `apps/` and `packages/` folders.
3. State the minimum Node version required by NestJS 12.
4. Write a short `README.md` explaining what the project is and where the documents are.

Constraints:
- Do not install dependencies and do not create the applications yet.
- Do not silently settle any choice the documents leave open: if you meet one, flag it.

Expected result: a repository that opens and reads well, with the structure in place and no application code.
```

### Prompt 2 — The three applications

Origin: request from the owner ("Go ahead and create the three applications"), optimized with section 8 of the
baseline. Status: done.

```text
Create the three project applications inside `apps/`, in the smallest form that starts and can be tested.

Context: a pnpm repository with the skeleton already in place. Chosen stack: Next.js for the interface, NestJS 12 for
the backend, in TypeScript with ESM modules. There is no database yet.

What to do:
1. `apps/api`: a NestJS application with a single endpoint, `GET /api/v1/health`, returning the service status. The
   controller must use an injected service, so dependency injection is exercised too.
2. `apps/worker`: a NestJS application with no HTTP server, which starts, logs a message and shuts down cleanly when
   it receives the stop signal. The queue will arrive with the database.
3. `apps/web`: a Next.js application with a single page that calls the API status endpoint from the server and shows
   whether the API responds. Next.js holds no domain logic: it calls the API.
4. Add root commands to build, type-check and start the three applications.
5. Write at least one automated test for the API.

Constraints:
- Use the current package versions and tell me which they are.
- No secrets in the repository: settings come from environment variables, with an example file.
- Work on a branch, not on `main`.

Verification: install, build, start the API and the interface and show that the page receives the API response;
start and stop the worker. Report the real outcome of every command, even if it fails.

Expected result: three applications that start, a passing test, and the commands documented in `CLAUDE.md`.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–1:00 | Title and the repository with documents only | What we build and where we start |
| 1:00–2:30 | Prompt 1 and the skeleton files | One repository for several applications |
| 2:30–4:30 | Prompt 2, read line by line | Context, steps, constraints, verification, expected result |
| 4:30–6:00 | `apps/api`: controller and service | The smallest API that can be tested |
| 6:00–7:00 | `apps/worker`: start and stop | An application with no server |
| 7:00–8:30 | `apps/web`: the page with the API on and off | The interface holds no logic: it asks the API |
| 8:30–9:30 | The two surprises: packages too recent and busy ports | Asking for the real outcome of commands |
| 9:30–10:00 | Recap and preview of episode 2 | What exists now, what comes next |

## Full script

**Opening (0:00–1:00)**

Hi, and welcome to the first episode. In this series we build a real product, one step at a time, together with an AI
assistant. It is called Iconweave OS. We start from the most concrete part: accounting, customers, deadlines, invoices
and payments. Today we lay the foundations: the project structure and three applications that start and talk to each
other.

The repository already holds the documents: the product specification and the rules for the assistant. Everything we
do starts from there.

**The skeleton (1:00–2:30)**

I did not write the first prompt: the assistant derived it from the specification. It asks for the project skeleton,
with no applications. We get a single repository that will hold three of them: the interface, the backend and a
worker. The benefit is that the three parts will be able to share the same types and the same validation rules.

Notice the constraint: install nothing and do not create the applications yet. Small steps you can check by eye.

**How the second prompt is built (2:30–4:30)**

The second prompt is the heart of the episode. My request was one line: create the three applications. The optimized
version has five parts. The context: what already exists and which stack we chose. The steps, one per application.
The constraints: current versions, no secrets, work on a branch. The verification: how to show it works. And the
expected result.

The part that makes the difference is the verification. I do not ask "check that it works". I ask to start the API
and the interface, to show that the page receives the response, and to report the real outcome of every command,
even if it fails.

**The API (4:30–6:00)**

Here is the API in NestJS. It has a single address, which answers with the service status. It is deliberately
minimal, but it has two pieces: a controller, which receives the request, and a service, which prepares the answer.
The controller receives the service from outside. That way we exercise right away the mechanism the whole backend
will rest on.

There is also a first automated test: small, but from today every change can be checked with one command.

**The worker (6:00–7:00)**

The worker is an application with no server: it does not answer requests, it will run background jobs. For now it
starts, logs a message and, when we ask it to stop, shuts down cleanly. The job queue will arrive with the database.

**The interface (7:00–8:30)**

The interface is in Next.js and has a single page. It holds no logic: it asks the API how it is doing and shows it.
Look: with the API running it says "active". Now I stop the API and reload: it says "not available", without
crashing. This is a rule we will carry along: the interface shows, the backend decides.

**Two surprises (8:30–9:30)**

Two things happened during the work that are worth telling. First: the package manager reported that the latest
NestJS version had been released too recently. Instead of bypassing the check, the assistant installed the previous,
already proven version. Second: the default ports were in use by other programs. It did not close them: it made the
ports configurable and tested on free ports.

In both cases I found out because I had asked for the real outcome of the commands.

**Closing (9:30–10:00)**

Let us recap: we have the structure, three applications that start, a test and the commands to work with. There is
no data yet. In the next episode we create the database and the accounting and customer tables. See you soon.
