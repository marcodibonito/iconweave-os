# Episode 15 — A new look

Planned length: about 10 minutes.

Status: being written. Outline and full script are written once the work is done.

## Goal

By the end of the episode the interface has the style of the new reference image, light and green, on every page,
without a single rule or a single piece of data having changed.

## Optimized prompts

### Prompt 1 — From dark to light, same as the image

Origin: owner's request ("I want to change the visual style, as in the attached image… as similar as possible,
ideally identical", base colour `#84a51c`, text `#294922`, illustrations with fal.ai within €5), optimized with
`docs/design/stile-dashboard.md` and the project rule about no invented data. Run by an agent on the Opus 5.5 model.

```text
Redo the interface style on the new reference image: it must be as close to identical as possible.

Context: the interface today is dark and purple, with shared variables and components. The new image is light: a
panel with wide corners, white cards, an icon-only sidebar with a curved edge, a header with navigation tabs, a large
greeting and, top right, the tiles of the main features with an illustration each. Look at the image before anything
else, and look at it again at every step.

Decisions already made:
- Base colour #84a51c instead of the purple in the image; text #294922.
- The main features in the tiles: Deadlines, Invoices, CRM, plus the "New" tile.
- Every block in the image is filled with real data from the system. Where the image has content we do not have, the
  block takes the closest real content; no invented number, name or text.
- A single theme: the light/dark switch is not built.
- The illustrations arrive as ready-made files: do not generate or replace them.
- White text on the base green reads poorly: measure contrast and use text that is dark enough.

What to do:
1. Shared variables and components: colours, radii, shadows, type, cards, buttons, tags, tables, forms, confirmation
   dialogs.
2. The structure: panel, icon sidebar with the curved edge, header with the three groups of entries, search and
   commands.
3. The Home page, block by block as in the image.
4. Every other page in the same style, without changing what it shows or what it does.
5. The style preview page and the document that describes it.

Constraints: no change to the API, the worker or the database; no new logic; no library; Italian texts; readable on
a phone and from the keyboard.

Verification: typecheck, build and tests; then a comparison in the browser, with the page side by side with the
image, block by block. Report the real outcome and every remaining difference.
```
