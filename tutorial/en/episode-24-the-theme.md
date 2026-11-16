# Episode 24 — The theme

Planned length: about 10 minutes.

Status: being written. For now it holds the prompts; the final goal, outline and full script come when the work is
done.

## Goal

By the end of the episode the owner picks the interface theme from the settings: green, blue, or customised colour by
colour, and the choice stays saved.

## Optimized prompts

### Prompt 1 — Where the theme is remembered: database and API

Origin: owner's request of 16/11/2026 ("in settings add a new option: Theme. 1. Green (the current one) 2. Blue (with
main colour #0082e4) 3. Custom: extract all the colours in use and let me change them, remembering the change"). The
choice to save it in the database, per user, is the assistant's: this way the theme follows the owner on every browser
and, tomorrow, every user of every company has their own. Run by an agent on the Opus 5.5 model.

```text
Prepare the place where the interface theme is remembered: a per-user preference, in the database, with its API.

Context: today the interface has a single theme, green, with colours as variables in a stylesheet. The owner wants to
choose between green, blue and custom, and wants the choice to stay. The page and the colours of the themes belong to
the next prompt: here only the data and the API are needed.

Decisions already made:
- The preference belongs to the user, inside their company. Someone who never chose has the green theme, with no saved
  row.
- The theme is one of `green`, `blue`, `custom`. Custom colours are a name → colour map, saved even when the chosen
  theme is another one, so going back to "custom" finds them again.
- A colour is only `#rrggbb`, six hexadecimal digits, lowercase. Nothing else: those values end up in a stylesheet, so
  they are data to be checked strictly, in the API and in the database.
- The allowed names come from a list shared by API and interface; a name outside the list is rejected.
- The change carries the version the user is looking at: if it changed, conflict.
- The theme is not an agent action: it does not go through the Governor and writes nothing to the audit.

What to do:
1. Shared contracts: the themes, the list of customisable colour names, the shape of request and response.
2. Database: a migration with the preference table, isolated per company like the others, one row per user, a version
   that grows with every change, valid colours enforced by the database too. Each constraint with its test.
3. Owner API: read the preference (default if absent) and save it.

Constraints: tests before code; no change to the interface; no data in the development database beyond the migration.

Verification: typecheck, build, tests and database tests, with the real outcome.
```

### Prompt 2 — The themes and the page to choose them

Origin: the same owner's request of 16/11/2026, after the delivery of Prompt 1. Run by an agent on the Opus 5.5 model.

```text
Build the interface themes and the page to choose them: Green, Blue, Custom.

Context: the API remembers per user the chosen theme (`green`, `blue`, `custom`) and a map of custom colours, with a
version. The interface colours are 44 variables in a stylesheet, today holding the green theme's values, and a test
checks their contrast.

What to do:
1. Themes as data: for each theme, the value of all 44 variables. Green is today's, identical. Blue is born from the
   main colour #0082e4: same structure as green, with tints, soft backgrounds, texts and dark button derived from the
   blue; status colours (paid, overdue, pending…) stay as always, because they carry meaning. The contrast test holds
   for every theme, not only green: if a pair in blue fails, the colour is fixed, not the test.
2. Applying the theme: the page arrives from the server already with the right colours, with no flash of green. The
   values written into the page are only those that pass the `#rrggbb` check: any other value is never written. The
   sign-in page, where there is no user yet, stays green. If the API does not answer, green.
3. In Settings, a "Theme" tab: the three choices with a preview made of colour swatches, the one in use marked.
   Choosing Green or Blue applies it right away.
4. Custom: all colours listed, grouped (main colour, surfaces, texts, statuses), each with its name in words, the
   colour picker and the value; "Start from Green" and "Start from Blue" fill the list; "Reset" brings one colour back
   to its starting value. A preview shows the result before saving.
5. Next to colour pairs that do not reach the minimum contrast, a warning in words with the measured ratio. It is a
   warning: the owner can save anyway.
6. Saving carries the version the page is looking at; if it changed, the page says so and reloads.
7. Illustrations and logo are green images and do not change with the theme: say so on the page.

Constraints: no library; the interface holds no domain rules; no colour written outside the theme data; Italian texts;
do not touch API and database.

Verification: typecheck, build and tests; then in the browser on free ports with a throwaway database: switch to Blue,
back to Green, a custom colour saved and found again after a new sign-in, an insufficient contrast flagged, the
conflict between two tabs. Report the real outcome and what you could not try.
```
