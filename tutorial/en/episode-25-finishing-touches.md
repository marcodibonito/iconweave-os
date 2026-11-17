# Episode 25 — Finishing touches

Planned length: about 10 minutes.

Status: being written. For now it holds the first prompt; the final goal, outline and full script come with the other
prompts of the episode.

## Goal

By the end of the episode the points left open by the two previous episodes are closed: the logo is a vector image, in
the Blue theme the information labels stand out, and the five doubtful icons have a chosen icon.

## Optimized prompts

### Prompt 1 — Vector logo, Blue labels, five icons

Origin: owner's request of 17/11/2026, answering the open points ("1. in the Blue theme change the colour of the
information labels 2. the svg logo is in the public folder under svg 3. Replace the icons listed"). The new label
colour and the five icons were chosen by the assistant, because the request did not name them. Run by an agent on the
Opus 5.5 model.

```text
Close three points left open in the interface.

1. Logo. The owner placed the vector logo in `public/SVG/logo.svg`. Use it in the band instead of the PNG: a vector
   image is sharp at any density, so it can go back to being as wide as the menu entries. The proportions are read
   from the file, and a test fails if the declared ones do not match. The folder name is uppercase: the address must
   respect it, because on the server case matters. The file must be visible without a session too, like the PNG.
   Before using it, check that it contains no scripts and no external references.

2. Blue theme. The "information" labels are blue on a blue theme and blend with the accent ones. In the Blue theme
   only, change the three "information" colours to a violet, far from both the theme's blue and the colours of the
   other statuses. The Green theme does not change. Contrast passes with the usual thresholds.

3. Icons. Five icons were "the closest one": replace them with these, checking they exist in the installed package.
   Notes: sticky note. Sales agent: horizontal ID card. Contracts: scroll with text. F24: public building. Dashboard:
   columns without axes. If a name does not exist, pick the closest and tell me.

Constraints: no library; icons are chosen only in their file; no owner file modified; update the style description.

Verification: typecheck, build and tests. Report the real outcome, the chosen colours with contrast, and the icon
names.
```

### Prompt 2 — The illustrations follow the theme

Origin: owner's request of 17/11/2026 ("the png images of the day section have been turned into svg so that the colour
changes with the theme"). The owner prepared the four vector files in `public/SVG/`. Run by an agent on the Opus 5.5
model.

```text
The four Home illustrations (deadlines, invoices, CRM, approvals) are green PNG images today, the same in every theme.
The owner redid them as vectors: use them instead of the PNGs, with the theme's colours.

Context: each file has a few very large paths and two to five fixed colours: a dark green, a mid green, a light green,
in one case a cream, and a white background rectangle. An image loaded as an external file cannot see the page's
colours: to follow the theme the drawing has to live inside the page.

What to do:
1. The server reads the four files and writes them into the page, replacing each fixed colour with the theme colour
   that plays the same role: dark → text, mid → main colour, light → tint. The mapping is an explicit table; a colour
   not in the table makes a test fail, it does not slip through.
2. The white background rectangle is not needed: the drawing sits on the card. Check that on the solid approvals card
   the result stays readable.
3. The content of the files is data: before writing it into the page, check that it holds only shapes and colours, no
   scripts, links or external references. A file that fails is not written, and the page stays up without the
   illustration.
4. The illustrations stay decorative, hidden from screen readers, at today's sizes.
5. The files are large: read them once, not on every request, and tell me how heavy Home is before and after.
6. The Theme tab no longer says that illustrations do not change.

Constraints: no library; no owner file modified; no fixed colour in the code; the PNGs are not deleted.

Verification: typecheck, build and tests. Report the real outcome, the colour table and the measured weights.
```

### Prompt 3 — The four tiles on the phone

Origin: owner's request of 17/11/2026 ("fix the 4 blocks at the top right in Giornata for the mobile view"); the
assistant measured the defects in the browser at 375 px. Run by an agent on the Opus 5.5 model.

```text
On the phone the four tiles at the top of Home (New, Deadlines, Invoices, CRM) are laid out badly.

What shows at 375 px wide: the two-by-two grid is pushed to the right and leaves a third of the screen empty on the
left; each tile is 127 px wide; the illustration overlaps the title ("Scadenze" ends up under the drawing); the text
below is cut with an ellipsis. The same empty space is there up to about 760 px.

What to do:
1. Below the width at which the band becomes the bottom bar, the grid takes the full content width: two equal
   columns, aligned with the edges of the cards below.
2. In each tile the drawing sits on top and the text below, with no overlap: full title, full numbers line on one or
   two lines, no ellipsis.
3. Tiles no longer have to be square: height follows the content, equal within the same row.
4. The "New" tile stays first, and its menu opens inside the screen.
5. Comfortable touch targets, no horizontal scrolling at 320 and 375 px.
6. Above that width nothing changes.

Constraints: style only, and the component only if needed; no new colour; update the style description.

Verification: typecheck, build and tests. Report the real outcome.
```
