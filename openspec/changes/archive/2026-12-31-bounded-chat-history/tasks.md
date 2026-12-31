# Tasks

## 0. Delivery

Feature: [#2455](https://github.com/usestead/stead/issues/2455). Cutovers:
[#2510](https://github.com/usestead/stead/issues/2510) and
[#2511](https://github.com/usestead/stead/issues/2511).

```text
master <- bounded-chat-history/proposal
       <- bounded-chat-history/tool-bodies   closes #2510
       <- bounded-chat-history/page-budget   closes #2511 and #2455
       <- bounded-chat-history/finalize
```

One linear stack: both layers change the history response and its web reader.
Create and publish every layer with `$gh-stack`, implement it with
`$openspec-apply-change`, and start it only after the proposal is approved.
`unseen-chat-outcomes` (#1664) changes other parts of the same API files. If it is
not merged when `tool-bodies` starts, this stack goes on top of its last
implementation layer.

| Layer         | Owns                                                                 | Authored lines (estimate) |
| ------------- | -------------------------------------------------------------------- | ------------------------- |
| `tool-bodies` | labels, the two on-demand reads, and steps that load on open         | 1,500                     |
| `page-budget` | byte-bounded pages, `hasOlder`, and the web behavior for short pages | 1,000                     |
| `finalize`    | spec sync, task records, and archive                                 | spec text only            |

Each layer merges alone. After `tool-bodies`, pages keep their message count.
Generated output (OpenAPI document and web client) is reported apart from the
estimates.

## 1. `bounded-chat-history/tool-bodies` (closes #2510)

- [x] 1.1 Add the label projection to the owner history response (D1); verify with unit tests: a large and a small part, an `edit` that keeps its path, an input that contains `\u0000`, and a failed `bash` with a large environment that keeps its command and `exitCode`. Add a property test: the previews are at most 4 KiB, and the projection never changes its argument.
- [x] 1.2 Omit `data.text` of context items from the owner history; verify that a checkpoint keeps its summary and that replay still reads the stored text.
- [x] 1.3 Add the tool body read and the context item read (D2); verify in integration tests the full body, the thumbnail, the exact context text, the removed server-only fields, and the not-found result for a running reply, after a Regenerate, and after a Regenerate that reuses the same `toolCallId`; and the full body of an old reply that names no Run.
- [x] 1.4 Add negative isolation tests for both reads: another owner, a message under the wrong Chat, and a non-owner on a public Chat, each equal to the response for random ids.
- [x] 1.5 Regenerate the OpenAPI document and the web client; verify `pnpm lint:openapi` and a clean second generation.
- [x] 1.6 Load the body when a tool row opens, with a loading state, an error state, and a retry; verify with stories, and with one that asserts no body request while all rows are closed.
- [x] 1.7 Check each tool renderer with a label: one test per tool compares its closed summary with that of the full part.
- [x] 1.8 Seed the body cache when stored history replaces the live reply (D5); verify with a `chat-page` story that an open row keeps its output and sends no request.
- [x] 1.9 Name the context item read in the inspection sentences of `docs/product/operator/repositories.md`, `docs/product/reference/locators/chat.md`, and `docs/product/reference/context-documents.md`, and add `.changeset/bounded-chat-history.md`. Run the API and web `lint`, `typecheck`, and focused tests, and the `chat-page` stories.

## 2. `bounded-chat-history/page-budget` (closes #2511 and #2455)

- [x] 2.1 Read rows in batches, end the page at the budget, and return `hasOlder` (D3); verify in integration tests the scenarios of "A history page is bounded by bytes" and "The history states whether older messages exist", and a `targetSeq` page.
- [x] 2.2 Add a property test: for random message sizes, a walk over `beforeSeq` returns each message one time, in order, and ends with `hasOlder: false`.
- [x] 2.3 Use `hasOlder` in the web query, the server prefetch, and the hydration seed; verify that a short page is not the start of the Chat.
- [x] 2.4 Make the three changes of D7; verify with one story for each scenario of "A page that fits the screen can load older messages", and one in which a load that adds nothing is followed by the next load.
- [x] 2.5 Add the answered message to a page that a reply ends (D4); verify in integration tests each case of "A page does not separate a reply from its message", and with `limit: 1`, where the page has only the reply. The page then holds the row that the existing Regenerate stories and E2E use. Add an adoption test: a finished reply over the budget keeps the loaded older rows, and its user message stays above it.
- [x] 2.6 Walk every page in the export (D6); verify 30 pages, and that a failed read reports a failure and saves no file. Verify that a public share of two pages still shows both.
- [x] 2.7 Regenerate the client, amend the changeset, and run the focused E2E `history-pagination.spec.ts` with one Chat whose first page ends by bytes.
- [x] 2.8 Measure the first page again on the same installation, read-only, and record it in the PR.

## 3. `bounded-chat-history/finalize`

Enter this branch with `$gh-stack` before `$openspec-sync-specs` writes.

- [x] 3.1 Sync the delta specs; compare the MODIFIED requirements with the canonical text, and check that no other active change edits them.
      The three MODIFIED requirements keep each scenario of the main text, and the main specs had no other edit since the
      proposal. `tool-search` also edits `tool-calling`, in other requirements. `owner-chat-history` is a new main spec.
- [x] 3.2 Verify `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`.
      Both pass.

Archive readiness, read from GitHub on 2026-12-31: #2516, #2522, #2524, and #2547 are merged. Their heads were green,
apart from one check that belongs to a run which GitHub cancelled, on #2522 and #2524. No review thread was open. Codex
found nothing in the commits that it reviewed. It did not review the last commits of #2522, #2524, and #2547. Leo ordered
the merge of all four in the working session, which put the proposal on `master`. #2547 is not a task of this change: it
shortens the block that an older page causes.

Archive movement, publication, review, and merge follow these tasks as
[Finalize](../../../../docs/development/feature-delivery.md#5-finalize) says.
