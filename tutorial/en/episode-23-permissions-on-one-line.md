# Episode 23 — Permissions on one line

Planned length: about 10 minutes.

Status: being written. For now it holds the first prompt; the final goal, outline and full script come with the other
prompts of the episode.

## Goal

By the end of the episode the "Agents and permissions" page fits in one screen: each permission takes one line and
opens only when needed.

## Optimized prompts

### Prompt 1 — Each permission opens and closes

Origin: owner's request of 16/11/2026 ("in settings, in Agents and permissions, make each permission collapsible to
recover vertical space"). Run by an agent on the Opus 5.5 model.

```text
On the "Agents and permissions" page each permission must open and close, to recover vertical space.

Context: today each permission is an always-open box with seven detail rows and its buttons. With more than ten
permissions granted the page is many screens long, and finding one permission means scrolling through all of it.

What to do:
1. Each permission becomes a collapsible section, closed when the page opens. Use the browser's native element, with no
   JavaScript: it works with the keyboard and with screen readers at no extra cost.
2. The closed line must be enough to decide whether to open it: operation name, maximum level, allowed resources in
   short, and status (in force, suspended, expired). A status other than "in force" must be visible without opening.
3. Once open, the permission shows exactly what it shows today: the same data and the same buttons (suspend,
   reactivate, revoke), with the same confirmations.
4. The same component also serves the permissions of unregistered agents.
5. On a narrow screen the closed line wraps neatly, with no horizontal scrolling.

Constraints: no change to the API, the Governor or the policy; no new or recomputed data; no library; only the colours
already defined; no outlines on surfaces, like the rest of the interface; Italian texts.

Verification: typecheck, build and tests, with a test of the component closed and open; then in the browser on free
ports with a throwaway database, at full width and at phone width. Report the real outcome and what you could not try.
```
