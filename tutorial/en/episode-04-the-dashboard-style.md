# Episode 4 — The dashboard style

Planned length: about 10 minutes. **In progress**: the outline and the full script are written when the work is done.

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

## Outline

To be written when the episode is complete.

## Full script

To be written when the episode is complete.
