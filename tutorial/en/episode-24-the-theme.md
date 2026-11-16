# Episode 24 — The theme

Planned length: about 10 minutes.

## Goal

By the end of the episode the owner picks the interface theme from the settings: green, blue, or customised colour by
colour, and the choice stays saved and follows them on every browser.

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

## Outline

| Time | What to show | Point to make |
| --- | --- | --- |
| 0:00–0:40 | Title, the request in three lines | It looks like a matter of taste, it is a matter of data |
| 0:40–2:00 | Where to remember it: browser or database | The theme is a user preference and follows the user |
| 2:00–3:30 | Prompt 1: a colour is only `#rrggbb`; the tests with hostile values | A colour ends up in the page: it is data to be checked |
| 3:30–4:40 | The table, the version, the shared list of 44 names | A test keeps list and stylesheet together |
| 4:40–6:20 | Prompt 2: Blue derived from one colour, the white that fails | Fix the colour, never the threshold |
| 6:20–7:50 | The Theme tab: three choices, the editor, the preview, the contrast warning | Warn, do not forbid |
| 7:50–9:00 | The browser test denied to the agent; I test it myself | A denial is not worked around: it is reported |
| 9:00–10:00 | What does not change with the theme, what stays open | What was not tested gets written down too |

## Full script

**Opening (0:00–0:40)**

Hi, welcome back. Today a request that looks small: in the settings I want to choose the theme. Green, as it is now.
Blue, with a colour I provide. And custom: all colours listed, I change them, and the program remembers. Three lines.
Inside there are two serious decisions.

**Where it is remembered (0:40–2:00)**

The first: "remembers" where? The short road is the browser. But I change computer and the theme is gone. The
assistant chooses the database, one row per user, and tells me it is its own choice, to be confirmed. This way the
theme follows me, and the day the program serves several companies each person will have their own.

And it decides one more thing: custom colours stay saved even if I go back to green. When I pick "custom" again, I
find them.

**A colour is data (2:00–3:30)**

The second decision is about security. A colour I choose ends up written inside the page, in a stylesheet. If any
text could get there, someone could close the style and open a script.

So the rule is strict: a colour is a hash sign and six hexadecimal digits. Nothing else. The API checks it, the
database checks it, and the interface checks it again before writing. Look at the tests: they try exactly the text
that closes the style and opens a script. Rejected by the API, by the database and by the interface.

**The table and the list (3:30–4:40)**

The rest of the first prompt is ordinary, and that is good. A table, one row per user, a version that grows with
every change: if I save from two tabs, the second one is warned.

Which colours can be changed? Forty-four: all the colour variables of the stylesheet. The list lives in the shared
contracts, and a test fails if the list and the stylesheet do not say the same thing.

**The blue (4:40–6:20)**

Second prompt. I gave one colour only: the main blue. A theme has forty-four. The agent derives the others: tints,
soft backgrounds, texts, the dark button. It leaves the status colours as they are, because paid and overdue carry a
meaning that does not depend on the theme.

And here the contrast test comes back, now valid for every theme. White on my blue scores three point nine; the
minimum is four and a half. So the text on blue is a midnight blue, not white. The rule in the prompt was: if a pair
fails, fix the colour, not the threshold.

**The tab (6:20–7:50)**

In Settings there is a new tab. Three choices, each with its swatches. I pick Blue: the page arrives already blue
from the server, with no flash of green.

In custom I change the text colour to a light grey. The preview changes right away, and a warning appears with the
measured ratio. I can save anyway, with a confirmation. It is the assistant's choice: warn, do not forbid. The
colours are mine.

**The test that did not happen (7:50–9:00)**

Now something that did not go as planned. The agent was meant to try the tab in the browser, on a throwaway
environment. To get in it needed to read the test token it had generated itself, and the permission system denied it.

It did not work around it. The assistant did not do it in its place. They wrote to me: this part is not tested, test
it yourself. I tested it, it works, and only then did we merge. It is the usual rule: a denial is not worked around,
it is reported.

**Closing (9:00–10:00)**

What does not change with the theme: the logo, the illustrations, the shadows. And the sign-in page stays green,
because there is no user there yet. One limit of blue: the information labels, which were already blue, now blend
with the accent ones.

It was a three-line request. It became a table, a security rule and a contrast test that holds for every theme. See
you next time.
