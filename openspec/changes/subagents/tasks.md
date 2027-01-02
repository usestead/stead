# Tasks

Track [#765](https://github.com/usestead/stead/issues/765) through
[Project tracking](../../../docs/development/project-tracking.md). On 2026-12-31 Leo named subagents as
a focus and delegated their contract, so the implementation layers are published above this proposal
before its review. Merge still needs Leo's permission.

## Delivery graph

```text
master <- subagents/proposal
       <- subagents/spawn
       <- subagents/control
       <- subagents/surfaces
       <- subagents/finalize
```

| Layer | Branch               | Parent     | Owns                                                                                                        | Authored estimate | Closes |
| ----- | -------------------- | ---------- | ----------------------------------------------------------------------------------------------------------- | ----------------: | ------ |
| 1     | `subagents/spawn`    | `proposal` | The spawn record, the `task` tool, the mode ceiling, the bounds, the first message, isolation, list filters |            ~1,900 | none   |
| 2     | `subagents/control`  | `spawn`    | `stop` for a subagent, the owner route, the source Chat on the Chat response                                |              ~900 | none   |
| 3     | `subagents/surfaces` | `control`  | The Subagents section, the link on a subagent's page, the tool row, the product E2E                         |            ~1,100 | none   |
| F     | `subagents/finalize` | `surfaces` | Spec sync, task records, and archive                                                                        |                ~0 | none   |

The layers stay linear: each reads what the one below adds. Each merges alone and leaves `master`
working. After layer 1 an operator who allows `task` gets delegation with results. The list filters
are in layer 1, because without them each spawn would add a row to the Chat list. Layer 1 creates
`.changeset/subagents.md`; later layers amend it.

No layer closes #765: its acceptance also asks for budget accounting, which stays with
[#170](https://github.com/usestead/stead/issues/170).

## 1. `subagents/spawn`

- [x] 1.1 Add the four spawn columns, the composite key, the check, and the index (design D1), generate the migration, and write its two manual steps: the column list of `SET NULL` and the trigger column (D6). Verify that the deletion of a source Chat keeps the owner of its subagents. Verify that `pnpm db:generate` then reports no change, that `db:check` passes, and "The datastore refuses a foreign spawn record" with an integration test.
- [x] 1.2 Add `runs.maxLiveSubagents` and `defaults.subagentSelector` to the configuration, the loader, and the published JSON Schema. Verify with loader tests for the default, `null`, a bad value, and an unknown selector.
- [x] 1.3 Extend the owner-accepted mode with the mode of the spawning Run (D3). Verify each scenario of "A subagent has no more authority than its creator" and the modified `chat-messaging` scenarios with integration tests.
- [x] 1.4 Add the spawn to the Chat writer's transaction and the `task` tool with its packaged description (D2, D4). Take the locks in the order of a `bash` call. Verify with integration tests for that order, for "Task creates a subagent", "A subagent starts in the place of its creator", "A subagent cannot create a subagent", "A Chat with many live subagents gets no more" with two concurrent calls, "A spawn is charged to the write chain with its answer", and "A spawn is not repeated after a worker failure".
- [x] 1.5 Add the subagent statement to the first message (D5). Verify the exact rendered text and both scenarios of "A subagent knows that it is one" with unit tests.
- [x] 1.6 Prove "The final reply returns to the creator" with integration tests that run both Chats through the worker with the scripted model.
- [x] 1.7 Exclude subagents from the Chat list, `chat://`, a date listing, the recency digest, and a search of all Chats (D6). Verify each scenario of "Subagents stay out of the lists of Chats", and "Forks and public shares carry no subagents", with integration tests.
- [x] 1.8 Document `task`: a tool reference, the operator page, the example permission group, the threat model, the glossary terms, and the changeset. Verify `pnpm lint:markdown`.

## 2. `subagents/control`

- [x] 2.1 Accept a subagent's locator in `stop` without a Machine, and offer `stop` with `task` (D8). Verify each scenario of "Stop ends the Run of a subagent" with integration tests.
- [x] 2.2 Add `GET /chats/:chatId/subagents` and `spawnedByChatId` on the Chat response. Verify "The owner lists the subagents of a Chat" with integration tests, and a clean second regeneration of the clients.
- [x] 2.3 Send the live record of a subagent with its source Chat, and keep it out of each cached list and out of the "Reply ready" notices. Verify "Open clients follow a subagent and keep it out of the list" with a gateway integration test, including that another owner receives nothing, and with web unit tests. Verify that the deletion of the source Chat sends the released subagents.

## 3. `subagents/surfaces`

- [x] 3.1 Add the Subagents section and the link to the source Chat. Verify with stories for no subagent, a running one, a completed one, and a failed one.
- [x] 3.2 Render the `task` row in the transcript with the title and a link. Verify with a story.
- [x] 3.3 Add a product E2E: a Run delegates, the section shows the subagent, its result starts or joins a Run of the source Chat, and the Chat list does not hold it. Amend the changeset.

## 4. `subagents/finalize`

Create `subagents/finalize` on top of `surfaces` with `$gh-stack` before `$openspec-sync-specs` writes.

- [ ] 4.1 Run `$openspec-sync-specs`. Name the new `subagents` specification in the `spec` field of `docs/product/reference/tools/task.md`. Verify `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`.
- [ ] 4.2 Confirm archive readiness: every task above is checked and `openspec status --change subagents` reports all artifacts done.

Archive movement follows. Then publish the finalize draft, self-review its diff, mark it ready, and
run the monitoring loop. Merge the stack only through `$gh-stack` and only with Leo's permission.
