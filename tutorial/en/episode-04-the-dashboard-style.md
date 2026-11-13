# Episode 4 — The dashboard style

Planned length: about 10 minutes.

## Goal

By the end of the episode the interface looks like the reference image chosen by the owner: sidebar, header with
greeting and clock, translucent cards. The style lives in a few reusable components.

## Optimized prompts

### Prompt 1 — Give the dashboard the style of the reference image

Origin: request from the owner ("the dashboard style must match the attached image"), optimized with
`docs/design/stile-dashboard.md`. Run by an agent on the Opus 5.5 model.

```text
Give the interface the style of the image `docs/design/riferimento-dashboard.webp`.

Context: a Next.js interface with two pages, sign-in and home, with a minimal style today. The rules derived from
the image are in `docs/design/stile-dashboard.md`: open the image and read the document before starting. From the
image we copy the style, not the content.

What to do:
1. Define colors, radii, spacing and fonts as shared variables, and a few reusable components: card, button, badge,
   list row, empty state.
2. Build the dashboard structure: icon sidebar, header with greeting and clock, card grid, bottom bar.
3. Apply the style to the sign-in page and the home page. The home page shows real data only; cards for parts not
   built yet show an empty state.
4. Add a style preview page, available in development only, showing every component with sample data marked as
   demo data.

Constraints:
- No made-up data in the real pages. Texts in Italian.
- No component library. Text must stay readable on the dark background.
- Do not change the sign-in logic: the interface keeps asking the API.
- It must work on narrow screens too.

Verification: typecheck, build and tests; then compare the preview page with the image and tell me what differs.

Expected result: side by side, the preview and the image are recognizable as the same interface.
```

### Prompt 2 — Full width, sidebar on the left, everything 15% smaller

Origin: request from the owner after using the pages ("the style must be full width, the sidebar must sit on the
left, resize everything by 15%"). Run by an agent on the Opus 5.5 model.

```text
Adjust the dashboard structure in three points, without changing colors, components or features.

What to change:
1. Full width: the content takes the whole window width, with no centered column and empty side margins.
2. Sidebar on the left: anchored to the left edge of the window, full height, fixed while the content scrolls.
3. Everything 15% smaller: fonts, spacing, radii, icons and cards reduced proportionally, by acting on the shared
   variables and not page by page.

Constraints:
- Smaller text stays readable: no text below 12 px and unchanged contrast.
- On very wide screens text lines do not become unreadable: cards lay out on more columns.
- On narrow screens everything stays usable, with no horizontal scrolling.
- The sign-in page stays a centered card.

Verification: typecheck, build and tests; then compare before and after on the preview page at 1440, 1100 and
380 px.
```

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–1:00 | The old interface next to the chosen image | Today we change the look, not the features |
| 1:00–2:30 | The image and the document deriving the rules | An image is not enough: you need written rules |
| 2:30–4:30 | The prompt | Copy the style, not the content; no made-up data |
| 4:30–6:00 | Shared variables and components | The style lives in one place |
| 6:00–7:30 | The preview page next to the image | How you verify a style |
| 7:30–8:30 | The real home page, with empty cards | An empty state beats a fake number |
| 8:30–9:30 | The declared differences and the corrected color | A reference can be improved, if you say so |
| 9:30–10:00 | Recap and preview of episode 5 | Now we fill the cards: customers and CRM |

## Full script

**Opening (0:00–1:00)**

Welcome back. We have a working sign-in and a bare home page. The owner picked an image and said: the dashboard must
have this style. Today we apply it, without changing a single feature.

**From the image to the rules (1:00–2:30)**

An image alone is an ambiguous reference: everyone sees different things in it. So, before the prompt, the image was
saved in the repository, and next to it there is a document deriving the rules: colors, corner radii, page structure,
fonts.

The document also says something the image cannot: what not to copy. The image comes from another application, with
lectures, playlists and weather. We care about the style.

**The prompt (2:30–4:30)**

Look at the constraints in the prompt. The first: no made-up data in the real pages. It is the strongest temptation
when you copy a dashboard: fill it with fake numbers because "it looks better". In business software a fake number is
a mistake.

The second: a preview page, visible in development only, with sample data declared as demo data. It lets us compare
the result with the image without polluting the real pages.

**The style in one place (4:30–6:00)**

Here is what the agent built. Colors and sizes are shared variables. The pieces of the interface are a few
components: the card, the button, the badge, the list row, the empty state. There is one structure: sidebar, header,
grid, bottom bar.

From today a new page is not drawn: it is composed from these pieces.

**The comparison (6:00–7:30)**

Now the verification. I open the preview page and put it next to the image. Same sidebar with the active item in
purple, same two-line greeting with the colored name, same large light clock, same translucent cards, same purple
ring.

At the top there is a band: "Demo data". Everything you see here is fake, and it says so.

**The real page (7:30–8:30)**

This instead is the real home page. The calendar shows the real month, with today highlighted. The deadline, invoice
and customer cards honestly say the section is yet to come. It looks less rich than the preview, and rightly so: it
will fill up with real data.

**The declared differences (8:30–9:30)**

The agent listed what differs from the image: the mountains in the background are missing, the clock is
twenty-four-hour, the bottom bar icons are line icons. They are small differences, and knowing they exist is more
useful than "it is identical".

One difference is deliberate. The gray of the smallest text, copied from the image, was hard to read on the cards.
The agent lightened it and flagged it, and the rule in the document was updated. Matching the reference does not mean
copying its flaws too.

**After real use: three adjustments (added)**

A few episodes later, using the real pages, the owner asked for three adjustments: full-width content, the sidebar
attached to the left edge, and everything fifteen percent smaller.

The last one is the interesting one. Shrinking everything by fifteen percent could mean touching hundreds of sizes.
Instead the agent introduced a single value, a scale factor, on which fonts, spacing, radii and icons depend.
Tomorrow the owner wants ten percent, or twenty? You change one number.

There are limits the scale cannot cross, though: no text below twelve pixels, and on phones form fields stay at
sixteen, otherwise the phone zooms the page at every tap. A single number is convenient, but readability has its
thresholds.

And full width has a consequence: on a very wide screen a line of text as long as the screen cannot be read. That is
why forms have a maximum width, and cards lay out on more columns.

**Closing (9:30–10:00)**

Let us recap: one style, a few components, a page to verify it and no made-up data. In the next episode we start
filling the cards with customers, suppliers and deals. See you soon.
