# Tasks

Track [#1664](https://github.com/usestead/stead/issues/1664) through
[Project tracking](../../../docs/development/project-tracking.md). On 2026-12-31 Leo delegated the
choice of this feature and its contract, and asked for the implementation as a stack. The layers are
therefore published above this proposal as one stack. Merge still needs Leo's permission.

## Delivery graph

```text
master <- unseen-chat-outcomes/proposal
       <- unseen-chat-outcomes/api
       <- unseen-chat-outcomes/marks
       <- unseen-chat-outcomes/triage
       <- unseen-chat-outcomes/position-api
       <- unseen-chat-outcomes/new-line
       <- unseen-chat-outcomes/finalize
```

| Layer | Branch                              | Parent         | Owns                                                                                         | Authored estimate | Closes              |
| ----- | ----------------------------------- | -------------- | -------------------------------------------------------------------------------------------- | ----------------: | ------------------- |
| 1     | `unseen-chat-outcomes/api`          | `proposal`     | The marker table, `unseenRun` on the Chat record, the `seen` route, live delivery, isolation |              ~900 | none (`Refs #1664`) |
| 2     | `unseen-chat-outcomes/marks`        | `api`          | Sidebar marks from the record, the acknowledgement, removal of the per-tab state             |              ~700 | `Closes #1664`      |
| 3     | `unseen-chat-outcomes/triage`       | `marks`        | The Unseen view, the shortcut, and the command palette entry                                 |              ~600 | none                |
| 4     | `unseen-chat-outcomes/position-api` | `triage`       | The seen position: columns, route, history field, isolation                                  |              ~700 | none                |
| 5     | `unseen-chat-outcomes/new-line`     | `position-api` | The New line, the button to it, and the report of the position                               |              ~900 | none                |
| F     | `unseen-chat-outcomes/finalize`     | `new-line`     | Spec sync, task records, and archive                                                         |                ~0 | none                |

The layers stay linear: each reads what the one below adds. Each merges alone and leaves `master`
working. After layer 1 the record carries a field that no client reads. After layer 2 the marks
agree on every device. Layer 3 only adds controls.

Create, publish, and rebase each layer with `$gh-stack`. Implement each with
`$openspec-apply-change`. Layer 1 creates `.changeset/unseen-chat-outcomes.md`; later layers amend it.

## 1. `unseen-chat-outcomes/api`

- [x] 1.1 Add `chat_seen_markers` to `apps/api/src/db/schema/` with forced RLS and its policies (design D3), and generate the migration with the baseline insert (D4) and the notify trigger (D5). Verify that `pnpm db:generate` then reports no change, that `db:check` passes, and that a migration test shows "The first start after the upgrade".
- [x] 1.2 Derive the unseen outcome for a set of Chats (D1) and add `unseenRun` to the Chat list item. Verify with integration tests for each scenario of "The Chat list item names the unseen outcome", and record the query plan and time of R2 in the PR body.
- [x] 1.3 Add `PUT /api/v1/chats/:id/seen` with the conditional marker write (D2). Verify with integration tests for each scenario of "The owner moves the seen marker to a named Run" and "A visit does not change the order of the Chat list".
- [x] 1.4 Negative isolation: verify each scenario of "The seen marker follows the owner scope of its Chat" with integration tests at the route and at the database.
- [x] 1.5 Send the Chat record when a Run starts or ends and when the marker moves (D5). Verify with unit tests of the record job and an integration test for each scenario of "Each open device receives a change of the unseen outcome".
- [x] 1.6 Regenerate OpenAPI, the live protocol, and the web client. Verify OpenAPI and AsyncAPI lint and a clean second regeneration.
- [x] 1.7 Add **Seen marker** and **Unseen outcome** to `docs/product/glossary.md` and create the changeset. Verify `pnpm lint:markdown`.

## 2. `unseen-chat-outcomes/marks`

- [x] 2.1 Read the `failed` and `unread` states of the list rows and the pinned rows from `unseenRun`, except on the row of the open Chat, and delete `unseenRunOutcomes` and `markChatSeen` from the active-runs context. Verify with the row stories and the active-runs tests.
- [x] 2.2 Send the acknowledgement by the rules of D6. Verify with tests for each scenario of "The client moves the marker only for a Run that it shows".
- [x] 2.3 Add a product E2E: a Run ends while the owner is elsewhere, a reload keeps the mark, and a visit clears it in a second browser context. Amend the changeset.

## 3. `unseen-chat-outcomes/triage`

- [ ] 3.1 Add the Unseen view to the Chat list (D7). Verify with stories for each scenario of "The Chat list has an Unseen view" and for the empty view.
- [ ] 3.2 Add the shortcut and the command palette entry (D7). Verify with unit tests of the order and wrap-around, and with stories for each scenario of "The owner can go to the next unseen Chat". Amend the changeset.

## 4. `unseen-chat-outcomes/position-api`

- [ ] 4.1 Add the seen position to the marker row (D8), with the baseline for existing Chats (D9). Verify that `pnpm db:generate` then reports no change, and that a migration test shows "The first start after the upgrade".
- [ ] 4.2 Add `PUT /api/v1/chats/:id/seen-position` and return the position with the newest history window. Verify with integration tests for each scenario of "The seen position records how far the owner has seen a Chat", with the isolation at the route and at the database.
- [ ] 4.3 Lower the position when Continue drops parts (D8), in the transaction that stores the kept parts. Verify with an integration test for "Continue drops parts that were seen".
- [ ] 4.4 Count the parts of a live and a stored reply with one shared function. Verify with a test that runs the same event logs through both, also with a notice, a steer, and a cut after a failed send.

## 5. `unseen-chat-outcomes/new-line`

- [ ] 5.1 Show the line and the button to it (D9). Verify with stories for each scenario of "The transcript separates new content from seen content".
- [ ] 5.2 Report the position. Verify with tests for each scenario of "The client moves the seen position to what it showed".
- [ ] 5.3 Add a product E2E: the owner leaves during a Run, and the line stands at the right tool call after it. Amend the changeset, and add **Seen position** to the glossary.

## 6. `unseen-chat-outcomes/finalize`

Create `unseen-chat-outcomes/finalize` on top of `new-line` with `$gh-stack` before
`$openspec-sync-specs` writes.

- [ ] 6.1 Run `$openspec-sync-specs`. Verify `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`.
- [ ] 6.2 Confirm archive readiness: every task above is checked and `openspec status --change unseen-chat-outcomes` reports all artifacts done.

Archive movement follows. Then publish the finalize draft, self-review its diff, mark it ready, and
run the monitoring loop. Merge the stack only through `$gh-stack` and only with Leo's permission.
