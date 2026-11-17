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
