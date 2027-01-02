# Tasks

## Delivery order

`master <- scheduled-runs/proposal <- scheduled-runs/core <- scheduled-runs/surfaces <- scheduled-runs/finalize`

The layers are stacked. The surfaces read the table and the routes read the store of the core layer.

| Layer      | Contents                                                                              | Estimate                        |
| ---------- | ------------------------------------------------------------------------------------- | ------------------------------- |
| `proposal` | This change                                                                           | 700 lines                       |
| `core`     | Table, times, tools, look, origin, context item                                       | 2,200 lines, half of them tests |
| `surfaces` | Owner routes, Session details, Settings, transcript row, operator and reference pages | 1,700 lines                     |
| `finalize` | Spec sync and archive                                                                 | moves only                      |

The scenarios of `scheduled-runs` are the acceptance of #2538.

## 1. `scheduled-runs/core`

- [x] 1.1 Add the table, the counter, and the origin `schedule` (D2). Add `stead_due_schedules()` and its provisioning. Decide the origin in the failover matrix and in the Credential map. Verify that `pnpm db:generate` then reports no change and `db:check` passes, and verify each scenario of the `model-failover` delta. Restart a Workspace client set whose owner connector the origin may not use, and verify each scenario of "A scheduled Run uses no owner Credential", with a Run of the owner before it. Call the function as the provisioned role.
- [x] 1.2 Add the time rules over `cron-parser` (D5). Verify each scenario of "The time rule is one instant or a cron expression", "A clock change does not lose or double a time", and the gap of "Schedules have limits" with unit tests in fixed zones, also for a next time that counts from a planned time in a repeated hour. Compare the gap rule with a list of real next times over a year for generated expressions.
- [x] 1.3 Add `schedule` and `unschedule` with their descriptions and failures (D6). Verify each scenario of the tool requirements, of "A repeated call makes no second schedule", and of the two limits, with two calls at the same time from two Chats.
- [x] 1.4 Add the look and the fire (D2, D3). Verify each scenario of "A due schedule starts a Run in its Chat", "A due schedule is not lost with the queue", "A due schedule waits for the Chat", "Missed times fire one time", "A failure does not stop a schedule", and "An archived Chat pauses its schedules" with integration tests over the real queue and a Run worker.
- [x] 1.5 Add the context item with its exception in the packaged prompt (D4), the ceiling, and the three refusals (D7). Verify each scenario of both requirements and of the `context-injection` and `chat-messaging` deltas. Read what the model fixture receives. "The operator rejects a tool later" has no test of its own: every call is decided by the per-call permission check, which has its own tests.
- [x] 1.6 Prove the isolation of the tools, the function, and the look between two owners with negative integration tests.
- [x] 1.7 Add the threats, the glossary term with the Run origin and failover entries, the SPEC entry, the failover column in `providers/routing.md`, the host trigger in `background-jobs.md`, and the changeset. Verify `pnpm lint:markdown`.

## 2. `scheduled-runs/surfaces`

- [x] 2.1 Add the four routes (D8) and regenerate the clients. Verify each scenario of "The owner manages schedules" and "Schedules stay with their owner and their Chat" over HTTP, with another owner. Verify a clean second generation.
- [x] 2.2 Add the section in Session details, the page in Settings, and the start of the turn in the transcript. Verify them with stories for no schedule, a paused one, one with a problem, a failed change, and an archived Chat.
- [x] 2.3 Verify a schedule from the request in a Chat to its pause and its removal with a browser test over the model fixture. A fire needs a wait of up to a minute, so an integration test over the real queue covers it, and one check by hand of its turn in the open Chat.
- [x] 2.4 Add the tool reference pages and the operator page. Verify `pnpm lint:markdown` and `pnpm format:check`.

## 3. `scheduled-runs/finalize`

- [ ] 3.1 Sync the deltas, name `scheduled-runs` in the `spec` field of both tool reference pages, archive the change, and verify `pnpm exec openspec validate --all --strict`. This needs approval of the proposal first.
