# Episode 25 — Finishing touches

Planned length: about 10 minutes.

## Goal

By the end of the episode the points left open by the two previous episodes are closed: the logo is a vector image, in
the Blue theme the information labels stand out, the five doubtful icons have a chosen icon, the Home illustrations
follow the theme, and the four tiles at the top of Home look right on the phone too.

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

### Prompt 4 — The extra pixel at 320 px

Origin: defect reported by the assistant after testing the tiles ("a one-pixel overflow") and owner's request of
17/11/2026 ("Yes, find it and fix it"). The assistant looked for the cause in the browser before writing the prompt.
Added after the episode was written: it is not in the outline. Run by an agent on the Opus 5.5 model.

```text
At 320 px wide the page is 321 px wide and can be dragged sideways. Find the cause and fix it.

What I measured on the preview page: the forms are what overflows. The fieldset, the form grid and every field
inside start 29 px from the edge and reach 321, so they are 292 px wide in a 262 px space. At 340 px the defect is
gone: it is a minimum width that does not fit on narrow screens.

What to do:
1. Find which rule imposes that minimum width (the field grid, the group box, or both) and make it yield when there
   is less room: fields shrink with the card, never beyond it.
2. It applies to every form in the interface, not just the preview: look for other grids with a fixed minimum width
   and apply the same criterion.
3. Above the width where the minimum already fitted nothing changes.
4. A test prevents a grid from going back to a fixed minimum that does not yield.

Constraints: style and tests only.

Verification: typecheck, build and tests. Report the real outcome and the rules changed.
```

### Prompt 5 — Sign-in follows the theme and gets the new logo too

Origin: owner's request of 17/11/2026 ("The login must respect the theme and the new logo too"). The assistant chose
how to remember the theme before sign-in. Added after the episode was written: it is not in the outline. Run by an
agent on the Opus 5.5 model.

```text
The sign-in page is always green today and has a placeholder logo made of dots. It must follow the theme and use the
real logo.

The problem: the theme is a user preference, saved in the database. On the sign-in page there is no user yet, so the
server does not know which theme to use.

Decision: the browser remembers the last theme used in a cookie. It is not a secret and identifies no one: it holds
only the theme name and, for custom, the colours. It is written when sign-in succeeds and when the theme is saved;
signing out does not delete it. The sign-in page reads it and applies it. With no cookie, green.

What to do:
1. The cookie is data coming from the browser: before use it goes through the same colour check that applies to the
   database. An unknown theme name, a colour that is not `#rrggbb`, a cookie that is too long or broken ⇒ green, with
   no errors.
2. The sign-in page, in both steps, arrives from the server already with the right colours, with no flash.
3. The placeholder logo gives way to the vector logo. The logo is white: on the light card it would not show, so it
   sits on a box in the main colour, with contrast measured for Green and Blue.
4. The sign-in page background has its own colour, already among the theme's: check that in Blue it is blue.
5. The Theme tab explains in one line that the sign-in page uses the last theme chosen on that browser.

Constraints: no change to the API or the database; no library; no user data in the cookie.

Verification: typecheck, build and tests, including those with hostile cookies. Report the real outcome and what you
could not try.
```

### Prompt 6 — The logo in the band and the days of the narrow calendar

Origin: two defects that surfaced while working on sign-in and on the overflow, and owner's request of 17/11/2026
("fix the two things that came up"). The assistant chose how to fix them. Added after the episode was written: it is
not in the outline. Run by an agent on the Opus 5.5 model.

```text
Fix two measured defects.

1. Logo in the side band. The logo is white and sits on the band's main green: in the Green theme contrast is 2.85
   against a minimum of 3 for a graphic mark. On the sign-in page the same logo already sits on a rounded box in the
   theme's dark green, where it reaches 5.38. Use the same box in the band too: one component and one rule for both
   places. The logo does not change; the box follows the theme.

2. Month calendar on narrow screens. The day circle has a minimum width that, between 320 and 360 px, exceeds the
   cell: it spills a few pixels into the next one. Seven 40 px columns do not fit in a 320 px screen, so the 40 px
   rule cannot be met in width here. The circle never exceeds the cell; the touch area is the whole cell, at least
   40 px tall. Write the exception in the style description, with the measurements.

Constraints: style, the logo component and tests only; no new colour.

Verification: typecheck, build and tests. Report the real outcome and the measurements.
```

### Prompt 7 — In the band, the logo with no background

Origin: owner's request of 17/11/2026, after seeing the dark box ("in the side bar the logo must have no background,
and on mouse hover only the mouse pointer changes"). Added after the episode was written: it is not in the outline.
Run by an agent on the Opus 5.5 model.

```text
In the side band the logo goes back to having no background: the owner saw the dark box and does not want it.

What to do:
1. In the band the logo sits directly on the green, with no box, as wide as the menu entries like before.
2. On hover nothing changes in its look: only the cursor changes, becoming the hand. Keyboard focus stays visible.
3. On the sign-in page the dark box stays: there the logo would sit on a white card and would not show.
4. The logo's contrast on the main green in the Green theme is 2.85, below the minimum of 3. It is the owner's
   choice: the palette test records it as a declared exception, with the value, instead of hiding it, and keeps
   demanding the minimum on the sign-in page.

Constraints: style, logo component and tests only; update the style description.

Verification: typecheck, build and tests. Report the real outcome.
```

### Prompt 8 — Two typefaces: one for titles, one for text

Origin: owner's request of 17/11/2026 ("change the fonts: for titles and headings use Barlow Condensed 400, for text
use Quicksand 400"), corrected shortly after: "do not use Barlow Condensed 400 but 500". The prompt below
carries the final weight. Added after the episode was written: it is not in the outline. Run by an agent on the Opus 5.5
model.

```text
Change the interface typefaces: titles and headings in Barlow Condensed, weight 500; everything else in Quicksand,
weight 400.

Context: today there is a single typeface, loaded by the project itself and not from the network at visit time, and
a single variable naming it. Strong weights (600, 700, 800) are used in many places to give hierarchy.

What to do:
1. Load the two typefaces the same way as the current one: served by the application, no request to external sites
   when the page opens, with Italian characters and the euro sign.
2. Two variables: one for titles, one for text. What counts as a title is an explicit list: page and card titles,
   section headings, the Home greeting, the large numbers in the tiles. Everything else is text.
3. Titles always at weight 500. A condensed typeface looks smaller at the same size: adjust the title sizes so they
   stay readable and hierarchical, and tell me what you changed.
4. Text at weight 400 by default. Where a strong weight distinguishes something today (buttons, labels, active
   entry, amounts), it stays a real weight of the new typeface, never a browser-simulated bold: load only the weights
   needed.
5. Numbers in columns must stay aligned: check that the new typeface has fixed-width figures where they are required
   today, otherwise tell me.
6. Code and technical values stay in the monospace typeface.

Constraints: no library; no change to colours or layout beyond what the typefaces impose; update the style
description.

Verification: typecheck, build and tests. Report the real outcome, the list of titles, the weights loaded and the
sizes changed.
```

### Prompt 9 — Type 10% larger

Origin: owner's request of 17/11/2026 ("make the fonts 10% bigger"). The choice to enlarge only the type, not the
whole interface, follows the words of the request. Added after the episode was written: it is not in the outline. Run
by an agent on the Opus 5.5 model.

```text
Enlarge all the interface type by 10%, titles and text, without enlarging the rest.

Context: almost all sizes are in rem and a single scale factor governs the whole interface. Changing that factor
would also enlarge spacing, boxes and icons: that is not what was asked.

What to do:
1. A single type multiplier, with its own name, set to 1.1. Every font size in the stylesheet goes through it, so
   next time one number changes.
2. Spacing, boxes, icons and targets stay as they are.
3. Where a larger text no longer fits its container (buttons, pills, top tiles, navigation tabs, narrow tables), the
   container yields or the text wraps: no clipped or overlapping text.
4. The minimum legibility threshold for small text does not go down.
5. A test fails if a font size does not go through the multiplier.

Constraints: style and tests only; no colour changes.

Verification: typecheck, build and tests. Report the real outcome and the places where you had to adapt a container.
```

### Prompt 10 — The smallest text at 13 px

Origin: owner's request of 17/11/2026 ("raise the 12 px text to 13px"), after learning that small texts were stuck at
the minimum threshold. Added after the episode was written: it is not in the outline. Run by an agent on the Opus 5.5
model.

```text
Raise the minimum text threshold from 12 to 13 px: no text in the interface may be below 13 px.

Context: the threshold is a single number. The smallest texts (labels, notes, counts on icons) rest on it, so they
will all grow together by one pixel.

What to do:
1. Change the threshold in one place and update the tests that check it.
2. The texts resting on the threshold live in tight containers: counts on icons, pills, table headers, calendar
   days, the month band. Check with numbers that they still fit and adapt only where needed.
3. Nothing else changes.

Verification: typecheck, build and tests. Report the real outcome and the adaptations.
```

### Prompt 11 — The four Home tiles, wider

Origin: owner's request of 17/11/2026 ("make the blocks at the top right in the Day group wider"). The assistant chose
how to widen them: fill the empty space next to the greeting without changing the height. Added after the episode was
written: it is not in the outline. Run by an agent on the Opus 5.5 model.

```text
Widen the four tiles at the top right of the Home (New, Deadlines, Invoices, CRM) on wide screens.

Context: from 1280 px up the tiles are fixed-size squares pushed to the right; the greeting sits on the left and an
empty space stays between the two (about 180 px at 1440 px). Below 1280 px they already have a full-width row of their
own.

What to do:
1. From 1280 px up the tiles fill the space to the right of the greeting: the greeting keeps the width of its text,
   the four tiles share the rest equally, never narrower than today. The height stays as today: they become rectangles
   wider than tall.
2. The drawing stays centred and the same size as today; the text uses the extra width (less truncation).
3. Nothing changes below 1280 px.
4. Update the tile style tests and the description in the style document.

Verification: typecheck, build and tests; measurements at 1280, 1440 and 1920 px. Report the real outcome.
```

### Prompt 12 — A test that failed at random

Origin: task drawn from the CI of 17/11/2026: pull request 41, which touched only documents, failed on a worker test.
The assistant wrote the prompt. Added after the episode was written: it is not in the outline. Run by an agent on the
Opus 5.5 model.

```text
Fix the worker test that fails at random: "with the send permission: the consent given from the dashboard queues the
job and the worker sends once" (apps/worker/src/mail/send.db.test.ts).

Context: the CI received 'EXECUTING' instead of 'COMPLETED'. The test's wait stops as soon as the ledger row is no
longer 'PENDING' or 'IN_PROGRESS'; but 'IN_PROGRESS' is not a ledger status, while 'EXECUTING' is. If the test reads
the row while the send is in progress, it stops waiting too early.

What to do:
1. Make the test wait until the row reaches a final status, taken from the ledger status type rather than written by
   hand where possible.
2. Look in the other database tests for waits of the same kind and fix those with the same defect.
3. Do not change application code: the defect is in the test.

Verification: typecheck, tests and PostgreSQL tests; the fixed test several times in a row. Report the real outcome.
```

### Prompt 13 — Out with the images nobody uses any more

Origin: owner's request of 17/11/2026 ("Yes, remove them", in reply to the proposal to remove the unused PNGs). Added
after the episode was written: it is not in the outline. Run by an agent on the Opus 5.5 model.

```text
Remove from the repository the seven PNG images the interface no longer uses: apps/web/public/logo.png, logo_new.png,
logo_round.png and the four files in apps/web/public/illustrazioni/ (approvazioni, crm, fatture, scadenze). The logo is
now public/SVG/logo.svg and the illustrations are the SVGs served from /illustrazioni-tema.

What to do:
1. Check that no code, test or live document still uses them.
2. The proxy lets the illustrazioni/ folder through without a session only for those PNGs: remove the exception,
   update the comment and the proxy test, which must say that folder now goes through sign-in like any other address.
3. Update CLAUDE.md and docs/design/stile-dashboard.md, which say the PNGs remain. Do not rewrite the historical
   entries in docs/DECISIONI.md.
4. Do not touch the SVGs in public/SVG/ or any other owner file.

Verification: typecheck, build and tests. Report the real outcome.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:40 | Title, the list of open points at the end of episode 24 | A list of open things is a work list |
| 0:40–2:10 | Prompt 1: the vector logo, the uppercase folder, the content test | An image is a file to read before using it too |
| 2:10–3:20 | The violet labels in Blue, the five icons | Where the request does not say, the assistant chooses and declares it |
| 3:20–5:00 | Prompt 2: the four vector drawings, the colour table | An external file cannot see the page's colours |
| 5:00–6:40 | The first version: a 1.4 MB page; the work sent back | The tests were green: a measurement gave the weight |
| 6:40–7:40 | The second version: cached files, 201 KB, colours changing | The drawing downloads once, the colour comes from the theme |
| 7:40–9:00 | Prompt 3: the tiles at 375 px, before and after; the fix extended to tablets | First measure the defect, then write the prompt |
| 9:00–10:00 | What was not tested, what stays | Write down which browser you looked with |

## Full script

**Opening (0:00–0:40)**

Hi, welcome back. The last two episodes ended with a list of open things: the blurry logo, two blues that blend,
five icons picked as "the closest one", illustrations that stay green under the blue theme. Today we close it, and
in the middle there is a delivery I had redone.

**The logo (0:40–2:10)**

I drop the vector logo in a folder and say so in one line. Before using it, the assistant opens it and reads it:
only paths and three colours, no script. Then it has a test check it, so the same holds for the next file.

And it notices something I cannot see on my Mac: I named the folder in uppercase. On the Mac upper and lower case
are the same; on the server they are not. The address uses the exact spelling, and a test compares it with the real
names on disk.

**The violet and the icons (2:10–3:20)**

Two requests I had written in a hurry: change the colour of the labels, replace the icons. With which colour? With
which icons? I had not said. The assistant chooses: a violet, far from the theme's blue and from the colours of the
other statuses, and five icons whose names it checked in the package. It tells me plainly: I chose this, it changes
in a minute.

**The drawings and the theme (3:20–5:00)**

Then the illustrations. I redid them as vectors on purpose, so they change colour with the theme. There is a
technical fact to understand here: an image loaded as a file cannot see the page's colours. To colour it from the
theme, the drawing has to be related to the page.

The prompt asks for an explicit table: the dark green becomes the text colour, the mid green the main colour, the
light green the tint. A colour that is not in the table makes a test fail. And the files, even though they are mine,
are data: they get checked before being written.

**A megabyte and a half (5:00–6:40)**

The agent delivers. Green tests, and in the browser the drawings have the right colours. It could have ended here.

The assistant measures the real page: one megabyte and four hundred kilobytes, every time Home opens. The paths were
written inside the page, twice, and the browser could not cache them. With the old images it was under five hundred
kilobytes, downloaded once.

No test said so. The work goes back with the number.

**Cached (6:40–7:40)**

Second version. The four drawings become files generated at build time, with a fingerprint in the name and a long
cache. The page holds only a reference two hundred characters long. The colour still comes from the theme, because
the variables are inherited inside that reference.

The page drops to two hundred kilobytes. I change three variables by hand to the blue values, and the drawings turn
blue.

**The phone (7:40–9:00)**

Last request: on the phone the four tiles at the top are laid out badly. Before writing the prompt the assistant
opens the browser at three hundred and seventy-five pixels and measures. Grid pushed to the right, a third of the
screen empty, the title under the drawing, the text cut with an ellipsis.

The prompt contains those measurements. The agent fixes it, and finds the same defect was there up to tablet width:
it fixes that and declares it. Afterwards each tile goes from one hundred and twenty-seven to one hundred and
sixty-nine pixels, and the text reads in full.

**Closing (9:00–10:00)**

What was not tested, because it has to be said. We saw the drawings in one browser only: on Safari and Firefox the
mechanism should hold, but nobody looked. And everything was seen on the preview page, not on Home after signing in.

The repository still holds images no page uses any more. And there is an old instructions file I asked to add and,
shortly after, to remove: the assistant had pointed out that it described a program that no longer exists. See
you next time.
