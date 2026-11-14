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

### Prompt 2 — The line in the menu band

Origin: defect reported by the owner with an image ("fix the visual glitch in the menu, there is a line at the
bottom"), diagnosed in review on the stylesheet. Run by an agent on the Opus 5.5 model.

```text
Remove the light line that shows in the green menu band, where the body of the band meets the curve at the bottom.

Context: the band is a green rectangle with two curved ends, drawn as two separate elements above and below. Where
the rectangle and the bottom curve touch, the browser leaves a gap of less than a pixel: the two elements have
half-pixel edges and the light background shows through. The bottom one is also flipped, and the flipped edge is
rounded differently.

What to do:
1. Make the two curves overlap the body of the band just enough that no gap is left, above and below, without
   changing the shape.
2. Check that the seam is invisible at several browser zoom levels and several window heights, not only the one you
   fixed it at.

Constraints: only the stylesheet of the band; no hand-written colour; the shape stays the one in the reference.

Verification: typecheck, build and tests; then zoom in on the seam in the browser and report what you see.
```

### Prompt 3 — Smaller tiles

Origin: owner's request ("make the tiles at the top right 25% smaller"). Run by an agent on the Opus 5.5 model.

```text
Shrink by 25% the four tiles at the top right of the Home page: "New" and the three main features.

Context: the tiles sit in the greeting row, on the right. Today they are larger than the owner wants.

What to do:
1. Width and height of the four tiles reduced by a quarter, with illustration, inner spacing and radii in
   proportion. Texts stay readable: do not go below the minimum size already used in the interface.
2. The tiles stay aligned to the right and with each other; the freed space goes to the greeting.
3. On a phone, check that the row stays tidy.

Constraints: only the style and, if needed, the declared sizes of the illustrations; sizes from variables.

Verification: typecheck, build and tests; measure the sizes in the browser before and after and report them.
```

### Prompt 4 — No outlines

Origin: owner's request ("also I don't like the borders. remove them all"), added to the Prompt 3 agent while it was
working.

```text
Remove the outlines from every surface of the interface.

Context: in the reference image the cards have no line around them: they stand out from the panel through white and a
soft shadow. Ours have a thin border on cards, tiles and framed items.

What to do:
1. Remove the outline from cards, tiles, framed items, panels, tags, light buttons, confirmation dialogs.
2. Then check that every surface is still distinguishable from its background: where it would vanish use a soft tint
   or the shadow, not a border.
3. Keep what the interface cannot be used without: the boundary of form fields, the keyboard focus ring, the error
   state, the separators between rows. Say so explicitly, so the owner can decide.

Constraints: from the variables, not rule by rule; no hand-written colour.

Verification: look at the style preview in the browser and report where you removed, what you kept and why.
```
