# Episode 12 — The first real runs

Planned length: about 10 minutes.

Status: being written. Outline and full script are written once the first real runs are over.

## Goal

By the end of the episode the mailbox and the calendar have talked to the real services for the first time, and the
defects that tests against fake services could not see are fixed, each with its own test.

## Optimized prompts

### Prompt 1 — The search with no results, and why messages are discarded

Origin: first real read of the mailbox started by the owner on 14/11/2026 ("I granted the permissions and started the
sync and the read"); defect diagnosed in review from the audit log. Run by an agent on the Opus 5.5 model.

```text
Fix the mailbox read: a search with no results currently makes the read fail.

Context: on the first run against the real mailbox, the lead read went through 48 messages and ended well. The next
three reads (F24 twice, leads once over a one-day window) failed in under half a second with "Gmail response not
readable": a single request, the list one. What separates the run that worked from the ones that failed is that the
failed searches had no results. Starting hypothesis: when only some fields are requested and there is nothing to
return, Gmail answers 200 with an empty body, which is not JSON. The fake service in the tests always answered with an
object.

Also: of the 48 messages read, 48 were discarded and none became a candidate. That may be right, but today there is
no way to tell: only the total of discarded messages is kept.

What to do:
1. Message list: a 200 response with an empty body is a page with no messages, not an error. This applies to the list
   only: for a message or an attachment an empty body is still an error. Also ask Gmail for the result estimate field,
   so the response is not left empty.
2. When a response cannot be read, the error message says how many bytes it had, and nothing else about its content.
3. The fake service in the tests learns to answer with an empty body, and the tests cover: empty list on the first
   page, lead and F24 reads that end well with zero messages, an empty body on a message that is still an error.
4. Discards are counted by reason: at the end of a read an informational notice reports how many messages were
   discarded for each reason in the rules. Numbers only: no sender, no subject. The reads page shows it in words.

Constraints: tests before code; no call to the real service; no schema change if the list of notices is enough; the
discard rules do not change.

Verification: typecheck, build, tests and database tests, with the real outcome.
```
