# Episode 28 — ChatGPT with the subscription

Planned length: about 10 minutes.

## Goal

By the end of the episode, on the owner's computer, the agents can use the ChatGPT plan instead of a pay-per-use key.
Sign-in happens in the browser with "Sign in with ChatGPT", OpenAI's official path for locally hosted apps: a command
opens OpenAI's page, the owner consents and the app registers itself, without asking anyone for a code. For the Claude
subscription we explain why not: Anthropic's terms forbid it. No agent calls a model yet.

## Optimized prompts

### Prompt 1 — Sign-in with the ChatGPT plan, adapter and worker

Origin: owner's requests of 17/11/2026 ("also add the option to connect OpenAI and Anthropic with subscriptions via
OAuth"; "it will be used locally … build the authentication"). The Anthropic part is excluded because Anthropic's terms
of use do not allow the subscription in third-party applications. The detailed design, from OpenAI's official
documentation, was written by the assistant. Run by an agent on the Opus 5.5 model.

```text
Add the route "ChatGPT with the subscription" (openai_chatgpt), only through the official "Sign in with ChatGPT" flow
for locally hosted apps. No real call during development.

1. Sign-in command, to be run only in the owner's terminal: listening on 127.0.0.1 before opening the browser, dynamic
   app registration, PKCE, fresh state and nonce, check of the identity token against OpenAI's published keys and of
   the permission to use the plan. It saves the credentials in a file outside the repository, with 600 permissions and
   an atomic write; it never shows a token.
2. Worker: reads the file, renews the token before it expires replacing token and refresh token together, reports
   "needs re-authorisation" when renewal is finally refused, never deletes credentials over a network error.
3. Adapter: Responses API with streaming on and storage off, instructions instead of a system message, response checked
   again against the schema; plan errors translated into our codes (usage limit: no new attempt
   with ChatGPT, the agent's fallback model takes over if there is one, otherwise the call fails).
4. Rules and database: United States region, no configuration in the entry, the new route allowed by the constraints.

Verification: typecheck, build, tests and PostgreSQL tests. Report the real outcome.
```

### Prompt 2 — API and the "Models" page

Origin: same owner's requests of 17/11/2026; second part. Run by an agent on the Opus 5.5 model.

```text
Bring the route "ChatGPT with the subscription" into the API and the "Models" page.

- Catalogue: the entry has no configuration fields; United States region with the reason; privacy note (Plus and Pro
  have no data processing agreement, Business does).
- Connections: authorised, needs re-authorisation or not configured, with the command to run in one's own terminal.
- Fixed explanation: the Claude subscription cannot be connected, because Anthropic forbids it in third-party
  applications.
- Demo in /anteprima-stile.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

## Outline

- **0:00–1:30** · The request: use subscriptions instead of pay-per-use keys. Why for Claude the answer is no:
  Anthropic's terms.
- **1:30–3:00** · For ChatGPT there is an official door: "Sign in with ChatGPT" for local apps, with dynamic
  registration. No codes requested by hand, no borrowed identities.
- **3:00–5:00** · The sign-in command: listening on 127.0.0.1, browser, PKCE, state and nonce, identity token check,
  permission to use the plan. No token on screen.
- **5:00–6:30** · Where credentials live and why not in `.env`: a file outside the project, 600 permissions, hourly
  renewal, "needs re-authorisation".
- **6:30–7:30** · The adapter: Responses API, stream on and store off, plan usage limit and fallback model.
- **7:30–9:15** · In the browser: the catalogue entry, the notes, the "needs re-authorisation" status, the Home row.
- **9:15–10:00** · What is left: the owner does the first real sign-in; privacy and plans.

## Full script

Today the owner asked for something very practical: instead of paying for models by usage with a key, use the
subscriptions they already have, ChatGPT and Claude, signing in from the browser, as some open-source programs do.

The first answer was no, and it needs explaining. For Claude, Anthropic's terms say that subscription sign-in, whether
Free, Pro or Max, is only for Claude.ai and Claude Code. A third-party application may not use it, and since January
these accesses are blocked. Some programs did it anyway, borrowing Claude Code's identity: for a company that wants to
play by the rules, that is not an option. For Claude we keep the direct API and Bedrock, which we already have. And the
page says so, so the question does not come back.

For ChatGPT, on the other hand, there is an official door. OpenAI calls it "Sign in with ChatGPT" and offers it to
open-source or locally hosted apps, like ours today. The interesting part is dynamic registration: the app does not
have to ask OpenAI for a code first. It introduces itself with a generic identifier, the owner consents in the browser
and OpenAI issues it an identifier of its own. No identities borrowed from other apps.

The command is `pnpm chatgpt:setup` and it runs only in one's own terminal. First it listens on 127.0.0.1, then it
opens the browser. Every attempt has a fresh state and nonce, and the code is protected with PKCE. When the browser
comes back, the command exchanges the code, verifies the identity token's signature against the keys OpenAI publishes,
and checks one precise thing: that the granted permissions include using the plan. At the end it prints only which
account signed in and where the credentials were saved. No token on screen.

Where do those credentials go? Until now the rule was: secrets live in the `.env` file. But these tokens last an hour
and every renewal brings a new one, including for the renewal itself. Rewriting `.env` every hour makes no sense, and
the database is no place for a token. So a separate file, outside the project, readable only by the user, written so
that an interruption can never corrupt it. It is an exception recorded in the decision log, until we have a secrets
manager.

The worker renews the token before it expires, one at a time even with several processes. If OpenAI refuses the
renewal for good, the worker removes the tokens and marks "needs re-authorisation": calls stop without even contacting
OpenAI. If the problem is the network instead, it touches nothing and tries again later.

The adapter talks to the Responses API, always streaming and storing nothing on OpenAI's servers, as the documentation
requires. The response is checked again against our schema. And when the usage included in the plan runs out, there
is no new attempt with ChatGPT: the agent's fallback model takes over, if there is one, with the usual data rules.

Let's see it in the browser. In the catalogue the "ChatGPT with the subscription" entry has no fields to fill, but a
list of notes: prices start at zero, it is a preview for local apps, Plus and Pro have no data processing agreement,
the data goes to the United States. In the connections the status is clear: authorised, needs re-authorisation or not
configured, with the command to run. And if the route needs re-authorisation and an agent uses it, Home flags it under
"To look at".

What is left? The first real sign-in will be done by the owner, in their own terminal. And one thing to keep in mind:
with the United States region, the ChatGPT plan is fine for code and research; personal data needs an override, or a
European or local model.
