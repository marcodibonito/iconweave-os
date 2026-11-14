# Episode 15 — A new look

Planned length: about 10 minutes.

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

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:50 | The dark interface next to the new image | Everything you see changes, nothing it does |
| 0:50–2:10 | The image, the two colours, the "in the image / ours" table | An image is not a spec: it has to be translated |
| 2:10–3:30 | Prompt 1: the decisions, white on green | Identical does not mean unreadable |
| 3:30–4:40 | The four generated illustrations, the cost | A spending cap, and staying far below it |
| 4:40–6:30 | The new Home next to the image, block by block; the other pages | Shared variables and components: change in one place |
| 6:30–7:40 | Prompt 2: the line in the band, the zoom before and after | A half-pixel defect has a precise cause |
| 7:40–9:10 | Prompts 3 and 4: smaller tiles, no outlines, what stays | "All" has to be understood, and exceptions stated |
| 9:10–10:00 | The remaining differences, the contrast test | The style has its tests, like everything else |

## Full script

**Opening (0:00–0:50)**

Hi, welcome back. For fourteen episodes the interface has been dark and purple. Today it changes its look: light,
green, with a different layout. This episode is unlike the others, because not a single rule of the system changes.
Everything you see does.

**Translating an image (0:50–2:10)**

I start from an image I like and two colours. The request is: identical. But the image belongs to another product: it
has notifications, assignments, an invitation to go premium. We have deadlines, invoices, approvals.

So the first job is a table: on the left what is in the image, on the right what we put there. The three tabs at the
top become the three menu groups. The promotional block becomes the pending approvals. And where the image has
content we do not have, nothing is invented: that has been a project rule since episode one.

**Identical, but readable (2:10–3:30)**

The prompt holds one decision that goes against the request. In the image, text on the solid colour is white. On my
green, white has a contrast below three to one: too little. So on green backgrounds the text is very dark green. And
that is not an opinion: there is a test that computes the contrast of every colour pair used for text, and fails if
one drops below the threshold.

The light/dark switch in the image is not there either: there is one theme, and a fake control is useless.

**The illustrations (3:30–4:40)**

The main feature tiles have an illustration. I had them generated: four images in the same outline style, with my two
colours. I had set a cap of five euros. They cost about sixty cents.

One detail: the one on the green card is made of dark outlines only, on white. On the page the white takes the colour
of the card, and the lines remain.

**Block by block (4:40–6:30)**

Here is the Home page, next to the image. The light panel, the curved band with the icons, the large greeting, the
tiles, the three rows of cards. The data is real: how many deadlines, which deals, how many invoices paid.

And the other pages? They changed their look without being rewritten, because colours, corners and shadows live in a
few variables and in shared components. The boring work of episode four pays off today.

**Half a pixel (6:30–7:40)**

I look at the result and see a light line in the menu band. I send a picture. The cause is precise: the band is made
of three pieces of the same colour, and where two pieces touch the browser leaves a half-pixel gap.

The prompt does not say "remove the line": it says why it is there. And it asks to check at several zoom levels, not
only the one where it showed. The solution is to make the pieces overlap by two pixels.

**"All" (7:40–9:10)**

Two more touches. The tiles a quarter smaller: easy, if the size lives in a variable. And then: "I don't like the
borders, remove them all".

All of which? The assistant read it as every outline in the interface, and removed them. But it kept four, and told
me: the boundary of the fields you type in, the keyboard focus mark, the error, the lines between rows. Without those
the interface is hard to use. In fact the field boundary was almost invisible, and is now darker. I decide whether to
remove them, but knowingly.

**Closing (9:10–10:00)**

Identical to the image? Almost. The band is shorter, because I have fewer icons. There are no progress bars, because
I have no real progress to show. The differences are written down, one by one, in the style document.

The system does exactly what it did yesterday. But now I feel like opening it. See you next time.
