# Tasks

## 0. Delivery

Feature: [#2455](https://github.com/usestead/stead/issues/2455). Cutovers:
[#2510](https://github.com/usestead/stead/issues/2510) and
[#2511](https://github.com/usestead/stead/issues/2511).

```text
master <- bounded-chat-history/proposal
       <- bounded-chat-history/tool-bodies      closes #2510
       <- bounded-chat-history/page-budget
       <- bounded-chat-history/reply-fragments  closes #2511 and #2455
       <- bounded-chat-history/finalize
```

One linear stack: each layer changes the history response that the next one
builds on. Create and publish every layer with `$gh-stack`, implement it with
`$openspec-apply-change`, and start it only after the proposal is approved.

| Layer             | Owns                                                          | Authored lines (estimate) |
| ----------------- | ------------------------------------------------------------- | ------------------------- |
| `tool-bodies`     | labels, the tool body read, and steps that load on open       | 1,300                     |
| `page-budget`     | the opaque cursor and pages that end between messages         | 900                       |
| `reply-fragments` | pages that end inside a message, and all whole-reply behavior | 1,900                     |
| `finalize`        | spec sync, task records, and archive                          | spec text only            |

Safe merge boundaries: after each layer. After `tool-bodies`, pages keep their
count and `beforeSeq`. After `page-budget`, a message over the budget still
arrives whole. In `reply-fragments`, the API and web parts are inseparable: a
fragment without the merge, the adoption rule, and the call summary would lose
content or a Regenerate warning.

Generated output (OpenAPI document and web client) is reported apart from the
estimates.

## 1. `bounded-chat-history/tool-bodies` (closes #2510)

- [ ] 1.1 Add the label projection to the owner history response (D1); verify with unit tests: a large and a small part, an `edit` that keeps its path, a failed `bash` that keeps its exit code, the 4 KiB limit, and an input with `\u0000`. Add a property test: every label is at most 4 KiB, and the projection never changes its argument.
- [ ] 1.2 Omit `data.text` of context items from the owner history; verify that a checkpoint keeps its summary and that replay still reads the stored text.
- [ ] 1.3 Add the tool body read (D2); verify in an integration test the full body, the removed server-only fields, and the not-found result after a Regenerate.
- [ ] 1.4 Add negative isolation tests for the body read: another owner, a message under the wrong Chat, and a non-owner on a public Chat, each equal to the response for random ids.
- [ ] 1.5 Regenerate the OpenAPI document and the web client; verify `pnpm lint:openapi` and a clean second generation.
- [ ] 1.6 Load the body when a step opens, with a loading state, an error state, and a retry; verify with stories, and with one that asserts no body request while all steps are closed.
- [ ] 1.7 Check each tool renderer with a label: one story or unit test per tool compares its closed row with the row of the full part.
- [ ] 1.8 Keep an open step's content when stored history replaces the live reply; verify with a `chat-page` story.
- [ ] 1.9 Add `.changeset/bounded-chat-history.md`. Run the API and web `lint`, `typecheck`, and focused tests, and the `chat-page` stories.

## 2. `bounded-chat-history/page-budget`

- [ ] 2.1 Replace `beforeSeq` on the owner history with `before` and `olderCursor` (D3); verify strict rejection of a malformed cursor and of `before` with `targetSeq`, both before a repository read. The public share keeps `beforeSeq`; its tests stay unchanged.
- [ ] 2.2 Read rows in batches and end the page at the budget (D4), with a larger message whole for now; verify the three scenarios of "A history page is bounded by bytes".
- [ ] 2.3 Add a property test: for random message sizes, a walk over `olderCursor` returns each message one time, in order, and ends with `null`.
- [ ] 2.4 Add a negative isolation test: a cursor from a Chat of another owner gives the ordinary not-found response.
- [ ] 2.5 Move the web query, the server prefetch, and the hydration seed to `olderCursor`; verify that a short page is not the start of the Chat, and that the first page is not fetched again after hydration.
- [ ] 2.6 Follow `olderCursor` to the end in the export; verify an export of 30 pages and that a failed read reports a failure and saves no file.
- [ ] 2.7 Amend the changeset. Regenerate the client. Run the focused E2E `history-pagination.spec.ts`.

## 3. `bounded-chat-history/reply-fragments` (closes #2511 and #2455)

- [ ] 3.1 Return fragments with `partOffset` for a message over the budget, and the digest in the cursor (D5); verify the scenarios of the fragment and stale-cursor requirements in an integration test, including a target larger than a page.
- [ ] 3.2 Extend the property test of 2.3 to parts: each part of each message arrives one time, in stored order.
- [ ] 3.3 Add `toolCallSummary` (D8); verify a legacy call without `classification`, a rejected call with `null`, and a fragment without calls.
- [ ] 3.4 Merge fragments and adopt by (`seq`, `partOffset`) (D6); verify with unit tests in `history.test.ts`, and a story in which an open step stays open and the scroll position holds when earlier parts load.
- [ ] 3.5 Mark a reply whose earlier part is not loaded, and give no total for a partial group; verify with a story.
- [ ] 3.6 Load all fragments before a stored reply replaces a live one (D7); verify with a story for success and one for a failed read.
- [ ] 3.7 Read the newest page again after a `409`; verify that no part of the replaced reply stays.
- [ ] 3.8 Use `toolCallSummary` for Continue and Regenerate; verify the two scenarios of "Turn actions use the whole reply".
- [ ] 3.9 Copy the whole reply (D8); verify a partly loaded reply and a failed load, and record a check on Safari or WebKit.
- [ ] 3.10 Add an E2E test with a seeded reply over the budget: open, scroll to its start, open a step, and reach the older message.
- [ ] 3.11 Measure the largest first page again on the same installation, read-only, and record it in the PR. Amend the changeset.

## 4. `bounded-chat-history/finalize`

Enter this branch with `$gh-stack` before `$openspec-sync-specs` writes.

- [ ] 4.1 Sync the delta specs; compare the MODIFIED requirements with the canonical text, and check that no other active change edits them.
- [ ] 4.2 Verify `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`.

Archive movement, publication, review, and merge follow these tasks as
[Finalize](../../../docs/development/feature-delivery.md#5-finalize) says.
