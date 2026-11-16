# Episode 23 — Permissions on one line

Planned length: about 10 minutes.

## Goal

By the end of the episode the "Agents and permissions" page fits in one screen, and the side band has its final shape:
straight and full height, with the logo at the top, the menu in the middle, settings at the bottom, Lucide icons and a
dark bar marking the active entry.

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

### Prompt 2 — The side band, straight and full height

Origin: owner's request of 16/11/2026 ("now I want you to change the side bar, without the webkit filter and full
height"). The "webkit filter" is the mask (`-webkit-mask`) that draws the two curved ends of the band. Run by an agent
on the Opus 5.5 model.

```text
Simplify the green side band: no more curved ends, and as tall as the window.

Context: today the band is a green block at mid height, with two curved "caps" above and below drawn with an SVG mask.
The owner wants it without the mask and full height.

What to do:
1. Remove the two curves and the mask: the band is a solid green rectangle, attached to the left edge, from the top to
   the bottom of the window, and it stays still while the page scrolls.
2. The icons of the active group remain a column centred vertically in the band; active entry, counts and targets do
   not change. If the icons do not fit in height (short window), the column scrolls inside the band, with no clipping.
3. On the phone nothing changes: the band stays the bar at the bottom.
4. Delete the variables and rules that only served the curves, and update the style description.

Constraints: stylesheet and style documents only; no new colour; no change to components unless needed; the width of
the band and the position of the content stay as they are today.

Verification: typecheck, build and tests. Report the real outcome.
```

### Prompt 3 — The logo at the top of the band, the menu right below

Origin: owner's request of 16/11/2026 ("in public there is the file logo.png, use it as the logo in the side bar. The
menu must be vertically aligned to the top. First the logo, then the menu"). Run by an agent on the Opus 5.5 model.

```text
Put the logo at the top of the side band and align the menu to the top, right below it.

Context: the band is a full-height green rectangle with the icons of the active group centred vertically. The owner
placed the logo in `apps/web/public/logo.png` (60 × 54 pixels, transparent background).

What to do:
1. At the top of the band the logo, which links to Home. It has an alternative text with the product name and is not a
   menu entry: screen readers meet it before the list of sections.
2. Below the logo, the menu: aligned to the top, no longer centred. Active entry, counts and targets do not change.
3. The logo is not distorted: it keeps its proportions and does not exceed its natural size.
4. Short window: logo and menu scroll together inside the band, with no clipping.
5. On the phone the band is the bar at the bottom: the logo does not appear there.

Constraints: no library; no new colour; no image file modified or regenerated; update the style description and add a
test that the logo is there, has its alternative text and links to Home.

Verification: typecheck, build and tests. Report the real outcome.
```

### Prompt 4 — Lucide icons

Origin: owner's request of 16/11/2026 ("for the icons use lucide icon"). It is the first library of the interface: so
far the icons were hand-drawn in a single file. Run by an agent on the Opus 5.5 model.

```text
Replace the hand-drawn icons with Lucide ones, across the whole interface.

Context: all icons live in a single file, `components/icons.tsx`: hand-written SVGs, each exported under a name
(HomeIcon, CalendarIcon…) and used by the pages. They have a size in reference pixels converted to rem, they are
decorative and hidden from screen readers.

What to do:
1. Add the official Lucide package for React to the interface, in a version that passes pnpm's checks without
   bypassing them.
2. The icons file stays the only place where icons are chosen: same exported names and same props, but each icon is
   the Lucide one with the same meaning. The pages do not change and never import Lucide directly.
3. Size in rem, stroke width, colour inherited from the text and icons hidden from screen readers stay as they are.
4. If Lucide has no clear equivalent for an icon, pick the closest one and tell me: no invented icons.
5. Import the icons one by one, so only the ones in use end up in the browser bundle.
6. A test fails if a page imports Lucide outside the icons file.

Constraints: no other library; no change to colours or layout; update the style description and the "no UI library"
rule, which from today has this exception decided by the owner.

Verification: typecheck, build and tests. Report the real outcome, the list of matches and the size of the browser
bundle before and after.
```

### Prompt 5 — The light band, like the reference

Origin: owner's request of 16/11/2026, with a reference image (`docs/design/riferimento-fascia-laterale.webp`:
"considering only the left side menu bar, adapt it to our side bar"). Only the left bar of the image matters. Run by
an agent on the Opus 5.5 model.

```text
Adapt the side band to the left bar of the reference image. The rest of the image does not matter.

What the reference shows: a narrow white bar, full height, set apart from the content by colour alone; the logo at the
top; thin grey icons with no box; the active entry coloured, with a small vertical line on the left edge of the bar;
two service commands at the bottom.

What to do:
1. The band goes from green to the white of the cards. No outline and no strong shadow: colour sets it apart from the
   panel.
2. The menu icons become grey, with no box. The active entry has a green icon and a small green vertical line on the
   left edge of the band, at its height; it no longer has the white square. On hover, the entry darkens.
3. These stay as they are: the logo at the top with the menu right below (today's decision, even though in the
   reference the menu sits lower), the counts next to the icons, the width of the band, scrolling in short windows.
4. On the phone the bottom bar follows the same style: white, grey icons, active entry green with the line on the top
   edge.
5. Colours are the ones already defined; each new colour pair (grey icon on white, active icon on white, keyboard
   focus) meets the contrast rules and has its row in the palette test.
6. Do not move the header commands (bell, settings, sign out) into the band: that is a separate discussion.

Constraints: style and style documents only; no colour outside the variables; no library.

Verification: typecheck, build and tests. Report the real outcome and the measured contrasts.
```

### Prompt 6 — Green again, menu in the middle, settings at the bottom

Origin: owner's request of 16/11/2026, after seeing the white band ("make the background the main colour again as in
the previous version, also align only the menu vertically to the centre (logo at the top) and move the settings to
the side bar, aligned to the bottom"). Run by an agent on the Opus 5.5 model.

```text
Three corrections to the side band, after seeing it white.

1. The background goes back to the base green, with the colours of the previous version: dark icons on green, active
   entry in the rounded white square, hover on the lighter green. Remove the small line and the colour aliases created
   for the white band. The phone bar goes back to green too.
2. The band has three zones: the logo at the top, the menu of the active group centred vertically in the remaining
   space, the settings at the bottom.
3. Settings leave the header and go to the bottom of the band: same icon, same count of actions to clarify, same look
   as the menu entries, active when on a settings page. They are not part of the group's list of sections.
4. Short window: the three zones scroll together, with no overlap and no clipping.
5. Phone: the bottom bar has no room for another entry; there, settings stay in the header.

Constraints: no new colour; the palette test goes back to checking the pairs on green; update the style description
and the tests that looked for settings in the header.

Verification: typecheck, build and tests. Report the real outcome.
```

### Prompt 7 — The active entry: a bar, not a box

Origin: owner's request of 16/11/2026 ("instead of the white box showing the selected function, replace it with a
vertical bar (like a left border) in a darker green (like the background of the + new lead button)"). Run by an agent
on the Opus 5.5 model.

```text
In the side band the selected entry no longer has the white box: a vertical bar on the left edge of the band marks it.

What to do:
1. Remove the white background and the shadow from the active entry: the icon keeps the colour of the others.
2. Add a vertical bar on the left edge of the band, at the height of the active entry, in the dark green of the "New
   lead" button. As tall as the entry, rounded on the inner side.
3. It applies to the menu entries and to settings at the bottom.
4. On the phone the bar sits on the top edge of the bottom bar, above the active entry, without sticking out of the
   rounded corners.
5. In short windows, where the band scrolls, the bar must not be clipped.
6. The active entry stays recognisable without colour: the bar is a shape, and the contrast between the dark green
   and the green of the band is measured in the palette test.

Constraints: style only; no new colour; update the style description.

Verification: typecheck, build and tests. Report the real outcome and the measured contrast.
```

### Prompt 8 — Icon stroke at 1.9

Origin: owner's request of 16/11/2026 ("set the icons' stroke to 1.9"). Run by an agent on the Opus 5.5 model.

```text
Change the stroke width of all icons from 1.6 to 1.9.

Context: the icons are Lucide ones, chosen in a single file, with an adapter that fixes size, colour and stroke width.
The width is a single number, in that file.

What to do:
1. Change that number, in one place only, under a name that says what it is.
2. Update the test that checks the width and the style description.
3. Do not touch the two icons in the stylesheet (checkmark and dropdown arrow), which have their own stroke.

Verification: typecheck, build and tests. Report the real outcome.
```

### Prompt 9 — The logo at its own size

Origin: the owner replaced the logo file with a smaller one (41 × 31) and accepted the fix proposed in review ("Yes,
fix it", 16/11/2026). Added after the episode was written: it is not in the outline. Run by an agent on the Opus 5.5
model.

```text
The logo file changed: it now measures 41 × 31 pixels, but the band declares it 60 × 54 and shows it wider than the
file, so enlarged and blurry.

What to do:
1. The declared dimensions are the real ones of the file.
2. The logo is never shown larger than its natural size; it stays centred in the band and links to Home.
3. A test reads the dimensions from the file and fails if the declared ones do not match: the next replacement of the
   file does not go unnoticed.

Constraints: only the logo component, its style, its test and the style description.

Verification: typecheck, build and tests. Report the real outcome.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:40 | Title, the permissions page many screens long | A day of touch-ups, eight short requests |
| 0:40–2:00 | Prompt 1: permissions closed, the line with level, resources and status | Closed does not mean hidden: the status shows |
| 2:00–3:10 | Prompts 2 and 3: curves gone, full-height band, the logo | "Webkit filter" was the mask: first understand the request |
| 3:10–4:40 | Prompt 4: Lucide, a single file, the five doubtful matches | The first library comes in through one door |
| 4:40–6:10 | Prompts 5 and 6: the white band from the reference, then green again | Trying and going back costs one commit |
| 6:10–7:40 | Prompt 7: the bar instead of the box; the phone where it did not show | Whoever decides looks with their own eyes |
| 7:40–8:40 | Prompt 8: stroke at 1.9, a single number | A choice in one place changes in a minute |
| 8:40–10:00 | The two pull requests, what stays open | Contrast is measured by a test, not by eye |

## Full script

**Opening (0:00–0:40)**

Hi, welcome back. No new features today: eight short requests, one after the other, born from using the program. I
will tell you all of them, including the one I asked for and then had removed. We start from the permissions page:
with all the permissions granted it had become many screens long.

**Permissions on one line (0:40–2:00)**

I ask for each permission to open and close. The assistant writes the prompt and adds two things I had not said.
First: use the browser element made for this, without a line of JavaScript, so keyboard and screen readers work on
their own. Second: the closed line must be enough to decide whether to open it. So operation, level, resources and
status. I can tell a suspended permission even when it is closed.

**The band and the logo (2:00–3:10)**

Then the side band. I write: without the webkit filter and full height. The assistant looks at the code and
understands I mean the mask that drew the two curves. Curves gone: a green rectangle, top to bottom. Then I drop a
logo file in the public folder and ask to use it. The agent does one more thing and declares it: it lets that file
through even for someone who is not signed in, otherwise the image showed up broken.

**Lucide icons (3:10–4:40)**

So far the icons were hand-drawn. I ask for Lucide. It is the first library of the interface, and the rule said: no
library until it is needed. The rule stays, with a written, dated exception.

Look at how it comes in: all icons already lived in a single file, each with a name. That file stays the only place
where they are chosen. The pages do not change, and a test fails if someone imports Lucide elsewhere. For twenty-six
icons the match was obvious. For five it was not, and the agent lists them: the closest one, not an invented one.

**White, actually no (4:40–6:10)**

I send an image: a white side bar, grey icons and a small line next to the active entry. The agent adapts it. I look
at it and I am not convinced: I want the background green again. I also want the menu in the middle and settings at
the bottom.

Going back cost one commit. And one thing from that attempt stayed: the layout, with the logo at the top and a
service command at the bottom.

**The bar and the phone (6:10–7:40)**

Last touch on the band: instead of the white box I want a vertical bar on the edge, in the dark green of the button.
The agent delivers, the tests are green.

The assistant opens the browser at phone width, and the bar is not there. It sends the work back with the
measurements it took. The agent does not find the cause in the stylesheet; it moves the small bar inside the entry,
and now it shows. The cause stays unproven, and that is how it is written down.

**A number (7:40–8:40)**

The icons look thin to me. I ask for a stroke of one point nine. It is a single number, in a single place, with a
name. That is why it takes a minute.

**Closing (8:40–10:00)**

Everything went in with two pull requests. What stays open: five icons are the closest choice, the logo is small for
high-density screens, and on the phone a count can cover a small piece of the bar.

One thing to take home. When the band was white, the base green was not enough for the active icon: two point eight
against a minimum of three. The eye did not decide that: a test said so. In the next episode that test matters even
more, because I will be the one choosing the colour. See you next time.
