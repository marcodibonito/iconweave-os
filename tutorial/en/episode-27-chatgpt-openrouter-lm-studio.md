# Episode 27 — ChatGPT, OpenRouter and LM Studio

Planned length: about 10 minutes.

## Goal

By the end of the episode the model catalogue is no longer Anthropic only. We add three routes that all speak the
same language, the OpenAI API:
- **OpenAI**, that is ChatGPT's models used through the API;
- **OpenRouter**, an aggregator that gives access to hundreds of models;
- **LM Studio**, which runs a model on the computer itself, so the data never leaves it.

For each route the code computes where the data ends up:
- OpenAI and OpenRouter are in the United States, unless the entry declares the European address;
- LM Studio is local, and only on an address of the computer itself.

The rules from the previous episode apply unchanged. No agent calls a model yet.

## Optimized prompts

### Prompt 1 — Rules, OpenAI-compatible adapter and worker

Origin: owner's request of 17/11/2026 ("I also want the option to use ChatGPT, OpenRouter and LM Studio"). The
detailed design, with the regions taken from the providers' documentation, was written by the assistant. Run by an
agent on the Opus 5.5 model.

```text
Add three routes to the model catalogue: openai, openrouter, lmstudio, with a single "OpenAI-compatible" adapter
(official openai SDK, Chat Completions). No real call.

1. Pure rules: each route's configuration is fixed in the entry and never contains a free-form address.
   - openai: "global" endpoint (United States) or "European" endpoint (eu.api.openai.com, EU).
   - openrouter: "global" endpoint (United States, routes anywhere) or "European" endpoint (eu.openrouter.ai, EU).
   - lmstudio: local region. The worker accepts only a loopback address (127.0.0.1, localhost, ::1).
   Cache multipliers for each route, never borrowed from Anthropic.
2. Database: a migration that allows the new routes and their configurations, each with its test.
3. Adapter: response constrained to a schema (json_schema) and checked again with Zod; errors and refusals translated
   into our codes; no SDK retries. On OpenRouter, ask for no data retention and no fallback to other providers. A fake
   provider for tests.
4. Worker: registers a route only if it finds its key (OPENAI_API_KEY, a separate key for the European project,
   OPENROUTER_API_KEY; for LM Studio LMSTUDIO_BASE_URL, which must be a loopback, and the optional key). It declares
   which routes are configured, never the values.

Verification: typecheck, build, tests and PostgreSQL tests. Report the real outcome.
```

### Prompt 2 — API and the "Models" page

Origin: same owner's request of 17/11/2026; second part. Run by an agent on the Opus 5.5 model.

```text
Bring the three new routes into the API and the "Models" page.

- Catalogue: inserting an entry with route OpenAI, OpenRouter or LM Studio, fields that change with the route,
  errors next to the field; computed region shown in words, with its explanation. For the European endpoint, explain
  that it needs OpenAI's European project or OpenRouter's Business plan.
- Connections: status of the three new routes as declared by the worker, with the steps to take and never the values.
- Fixed note: a ChatGPT subscription is no use to the agents; they need the OpenAI API.
- Demo in /anteprima-stile with one entry per route.

Verification: typecheck, build, tests and PostgreSQL tests; check in the browser. Report the real outcome.
```

## Outline

- **0:00–1:00** · The request: not only Anthropic, but also ChatGPT, OpenRouter and LM Studio. What "ChatGPT" really
  means for an agent.
- **1:00–2:30** · One adapter for three providers: they all speak the OpenAI API's language.
- **2:30–4:30** · Where the data ends up: global and European addresses, why global OpenRouter counts as the United
  States, why LM Studio is local only on an address of the computer itself. No address written in the entry.
- **4:30–6:00** · The keys: one for the global endpoint and one for the European one; what happens when one is
  missing. No data retention on OpenRouter.
- **6:00–8:30** · In the browser: the catalogue with the region and the reason, the per-entry connection status, the
  form that changes with the route, the ChatGPT note.
- **8:30–10:00** · What is left: no real call, budget and model comparison.

## Full script

In the previous episode the owner gained the ability to choose each agent's model. But the catalogue knew only one
provider, Anthropic. Today's request is clear: I also want to be able to use ChatGPT, OpenRouter and LM Studio.

First a clarification, because everybody asks. "ChatGPT" for an agent is not the subscription we use in the browser.
Plus, Pro or Business give access to the app, not to the API. A program that talks to a model needs an OpenAI API key,
paid by usage. We say so on the page too, so nobody tries.

The good news is that the three providers speak the same language. OpenAI invented the format of its requests,
OpenRouter adopted it for all its models, and LM Studio imitates it on our own computer. So one adapter is enough:
same code, three routes. It uses the official OpenAI SDK, asks for a response constrained to a schema and then checks
it again with our own schema, because a local model can get it wrong. Errors become our codes, as for Anthropic, and
the SDK never retries on its own.

Now the part that matters: where the data ends up. Each catalogue entry only says "global endpoint" or "European".
The real address is never written: it lives in a table of constants in the code. It is a security choice: if the
entry could hold an address, someone could send our data wherever they liked.

OpenAI on the global address processes data in the United States. On the European address it processes it in Europe,
but that needs a project created with the Europe region, reserved to eligible customers and a little more expensive.
OpenRouter on the global address routes to providers all over the world: we do not know where the request ends up, so
the code picks the most cautious answer, United States. On the European address it stays in Europe, but only on the
Business or Enterprise plans. And LM Studio? The model runs on the Mac, the data never leaves: local region. But only
if the address is the computer's own. The worker rejects any other address, even one on the home network.

The consequences show up at once with last episode's rules. A model on global OpenRouter is fine for the CTO's code
and for research, but not for mail triage, which touches personal data. The same model on the European address is
fine. And a model in LM Studio is fine for everything.

The keys. OpenAI has two, because the European project has its own: a European entry never uses the global key. If
the European key is missing, the call does not go out, it is logged as "provider not configured" and the fallback is
tried. On OpenRouter we explicitly ask not to retain data and not to fall back to other providers. LM Studio needs no
key. As always, keys live in the environment file and only the worker reads them; it declares which routes work,
never the values.

Let's see it in the browser. In the catalogue each entry has its region and, below it, the reason in words. Next to it
is the entry's connection status: here the European OpenAI entry says "route configured, European endpoint not",
because the European project key is missing. In the form for a new entry, if I pick OpenAI the "Endpoint" field
appears with an explanation of what it needs, along with the note about the ChatGPT subscription. If I pick LM Studio
there are no fields to fill, prices start at zero, and there is nowhere to type an address.

What is left? Again today, no real call: we have only connected the wires. Budget limits and model comparison are
still missing. But the owner can now choose between Anthropic, OpenAI, hundreds of models through OpenRouter and a
model on their own Mac, and the system always tells them where the data would go.
