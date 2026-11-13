# Episode 1 — The repository, the rules and the structure

Planned length: about 10 minutes.

## Goal

By the end of the episode there is a Git repository holding the project documents, the rules the AI assistant must
follow, the tutorial folder and the empty project skeleton, ready to receive the applications.
There is no application code yet. That is deliberate, and the episode explains why.

## Optimized prompts

### Prompt 1 — Create the repository and save the documents

Origin: request from the owner.

```text
Turn this folder into a Git repository and connect it to the remote repository `iconweave-os` on GitHub.

Context: the folder only contains `CLAUDE.md` and the `docs/` folder with the project specification. The previous
code is not reused: we start from scratch.

What to do:
1. Check that the remote repository exists, that it is empty, and whether it is public or private.
2. Create a `.gitignore` that excludes dependencies, build output, environment files with secrets, and local editor
   and operating-system files.
3. Make a first commit with the existing documents, with a commit message in Italian.
4. Connect the remote repository.

Constraints:
- Do not publish anything if the remote repository is public or not empty: stop and tell me.
- No secrets in the repository.

Expected result: a local repository with an initial commit and the remote configured; tell me what you found on the
remote and whether you published or not.
```

### Prompt 2 — The tutorial folder and the working rule

Origin: request from the owner.

```text
I want to document the development for a series of YouTube videos.

What to do:
1. Create the `tutorial/` folder with two subfolders, `it/` and `en/`: every episode exists in Italian and English.
2. Each episode lasts about ten minutes, so it groups several prompts. For each episode write: goal, optimized
   prompts, a bullet outline with timings, and the full script to read.
3. Write a permanent rule in `CLAUDE.md`: before running any operation, write in the tutorial the optimized prompt
   for what you are about to do. This applies to the prompts I send you, which must be rewritten in optimized form,
   and to the tasks you derive from the documents in `docs/`.
4. After writing the prompt, go ahead on your own without waiting for my approval.

Expected result: the `tutorial/` folder with an episode index, the first episode written in both languages, and the
rule added to `CLAUDE.md`.
```

### Prompt 3 — The project skeleton

Origin: task derived from `docs/progetto-baseline-v3.2.md`, section 8.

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
- Do not install dependencies and do not create the applications yet: they come in the next episode.
- Do not silently settle any choice the documents leave open: if you meet one, flag it.

Expected result: a repository that opens and reads well, with the structure in place and no application code.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–1:00 | Title and the folder with documents only | What the series is about and what we build |
| 1:00–2:30 | `docs/` and `CLAUDE.md` | Documents first, code second: the specification guides the AI |
| 2:30–4:30 | Prompt 1 and its execution | How to write a prompt with context, constraints and expected result |
| 4:30–5:30 | The check on the remote repository | The AI stops: the repository is public. Why that is the right behavior |
| 5:30–7:30 | Prompt 2, the `tutorial/` folder, the rule in `CLAUDE.md` | Making a working rule permanent |
| 7:30–9:00 | Prompt 3 and the project structure | Why one repository with several applications |
| 9:00–10:00 | Recap and preview of episode 2 | What exists now, what comes next |

## Full script

**Opening (0:00–1:00)**

Hi, and welcome to the first episode of this series. Here we build a real product, one step at a time. It is called
Iconweave OS: a platform where AI agents work like the departments of a company, under precise rules and with a
person who approves the important decisions. We will not start from the agents. We will start from the most concrete
part: accounting, customers, deadlines, invoices and payments.

We do the development together with an AI assistant. In each episode I show you the prompts I use, and above all how
they are written.

**Documents first (1:00–2:30)**

Look at what is in this folder: no code. Only documents. There is a specification, which we call the baseline,
describing what the product must do, which rules cannot be broken and which decisions are still open. Then there is a
decision log, and a file called CLAUDE.md with the instructions for the assistant.

This is the first tip of the series: an AI assistant works as well as what you give it to read is clear. If the rules
are written down, it follows them. If they are only in your head, it guesses them.

**The first prompt (2:30–4:30)**

Now we create the repository. Look at how the prompt is built. I do not write "create a repository". I write four
things. First, the context: what is in the folder and where we start from. Second, the steps I expect. Third, the
constraints: what it must not do. Fourth, the expected result, meaning how I know it is done.

Constraints are the part people usually forget. Here I put two: no secrets in the repository, and do not publish
anything if the remote repository is public or already contains something.

**The assistant stops (4:30–5:30)**

And here is why that constraint mattered. The assistant checks the remote repository and finds that it is public. Our
documents contain company information, so it does not publish: it creates the repository locally, connects the remote
and stops to ask. That is exactly what I want. An action that cannot be undone, like making something public, should
not be taken on its own initiative.

**A rule that stays (5:30–7:30)**

Second prompt. I want this work to become a video series, so I ask for a tutorial folder, in Italian and in English.
But above all I ask for a rule: before doing anything, the assistant must write the optimized prompt for what it is
about to do.

Notice where this rule ends up: in the CLAUDE.md file. If I only said it in the chat, it would hold for this
conversation. Written in the file, it holds for all the next ones.

**The skeleton (7:30–9:00)**

Third prompt. I did not write this one: the assistant derived it from the specification. Section eight says how the
project is laid out: an interface in Next.js, a backend in NestJS and a worker for background jobs, all in the same
repository. A single repository means the three parts share the same types and the same validation rules.

For now we only create the skeleton: the folders, the base configuration, a file explaining what the project is. No
applications and no dependencies. A small step you can check by eye.

**Closing (9:00–10:00)**

Let us recap. We have a repository with the documents, a written working rule, the tutorial folder and the project
structure. We wrote no code, and that is fine: we prepared the ground so that every next step can be verified.

In the next episode we create the three applications and make them talk to each other. See you soon.
