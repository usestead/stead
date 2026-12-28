## Delivery graph

Serves [#1903](https://github.com/usestead/stead/issues/1903). The feature has no cutover
sub-issues: the layers below reference the issue, and the last implementation layer closes it.
Leo asked on 2026-12-25 to implement the proposal in stacked PRs, with a review between the layers, and to mark each PR ready once it settles. That request authorizes the implementation layers before the proposal merges. It does not authorize a merge.

```text
master <- chat-to-chat-messaging/proposal
       <- chat-to-chat-messaging/foundations
       <- chat-to-chat-messaging/message-item
       <- chat-to-chat-messaging/message-runs
       <- chat-to-chat-messaging/live-delivery
       <- chat-to-chat-messaging/live-signals
       <- chat-to-chat-messaging/chat-writer
       <- chat-to-chat-messaging/owner-surfaces
       <- chat-to-chat-messaging/reply-items
       <- chat-to-chat-messaging/reply-worker
       <- chat-to-chat-messaging/reply-drops
       <- chat-to-chat-messaging/replies
       <- chat-to-chat-messaging/send
       <- chat-to-chat-messaging/end-to-end
       <- chat-to-chat-messaging/write-back
       <- chat-to-chat-messaging/finalize
```

| Layer | Branch                                  | Parent                                  | Owns                                                                                                                          | Authored estimate | Closes              |
| ----- | --------------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------: | ------------------- |
| 1     | `chat-to-chat-messaging/foundations`    | `chat-to-chat-messaging/proposal`       | The write chain table and store, and the stored queue pause with its label                                                    |            ~2,200 | none (`Refs #1903`) |
| 2a    | `chat-to-chat-messaging/message-item`   | `chat-to-chat-messaging/foundations`    | The pending item of a Chat-to-Chat message, its context item, and the body artifact                                           |            ~2,200 | none (`Refs #1903`) |
| 2b    | `chat-to-chat-messaging/message-runs`   | `chat-to-chat-messaging/message-item`   | The message-started Run on a Chat with no live Run: its mode, its start, and chain membership                                 |            ~3,450 | none (`Refs #1903`) |
| 2c    | `chat-to-chat-messaging/live-delivery`  | `chat-to-chat-messaging/message-runs`   | A live Run takes an eligible message at a step boundary, and no taken message is lost                                         |            ~2,400 | none (`Refs #1903`) |
| 2d    | `chat-to-chat-messaging/live-signals`   | `chat-to-chat-messaging/live-delivery`  | An eligible message signals the worker and wakes a Run that waits                                                             |            ~1,800 | none (`Refs #1903`) |
| 2e    | `chat-to-chat-messaging/chat-writer`    | `chat-to-chat-messaging/live-signals`   | The writer service with its refusals, the charge and the limit with its setting                                               |            ~2,260 | none (`Refs #1903`) |
| 3     | `chat-to-chat-messaging/owner-surfaces` | `chat-to-chat-messaging/chat-writer`    | The deliveries API for a pending message, the pending list row, and the transcript notice                                     |            ~1,800 | none (`Refs #1903`) |
| 4a    | `chat-to-chat-messaging/reply-items`    | `chat-to-chat-messaging/owner-surfaces` | The stored kinds, the context items, and the transcript notices of a fallback relay and a failure notice                      |            ~1,600 | none (`Refs #1903`) |
| 4b    | `chat-to-chat-messaging/reply-worker`   | `chat-to-chat-messaging/reply-items`    | The worker that sends a relay or a notice one time, and the event of a dropped one                                            |            ~2,570 | none (`Refs #1903`) |
| 4c    | `chat-to-chat-messaging/reply-drops`    | `chat-to-chat-messaging/reply-worker`   | The history field and the transcript notice of a dropped relay or notice                                                      |            ~1,490 | none (`Refs #1903`) |
| 4d    | `chat-to-chat-messaging/replies`        | `chat-to-chat-messaging/reply-drops`    | The job at the end of a message-started turn, and the line that says what occurs without a write                              |            ~1,810 | none (`Refs #1903`) |
| 2f    | `chat-to-chat-messaging/send`           | `chat-to-chat-messaging/replies`        | `write` on a Chat locator: the tool path, the permission rule, the result, the prompts, and the pages that the switch changes |            ~1,900 | none (`Refs #1903`) |
| 2g    | `chat-to-chat-messaging/end-to-end`     | `chat-to-chat-messaging/send`           | The checks in a running stack, the inherited scenarios of 2.6, and the pages that describe lower layers                       |              ~850 | `Closes #1903`      |
| 2h    | `chat-to-chat-messaging/write-back`     | `chat-to-chat-messaging/end-to-end`     | A write back earns no relay, with its record, its context item, and the `write` description                                   |            ~1,000 | none (`Refs #1903`) |
| F     | `chat-to-chat-messaging/finalize`       | `chat-to-chat-messaging/write-back`     | Spec sync, task records, and archive                                                                                          |       ~0 authored | none                |

The layers are one linear stack, because each reads what the layer below adds.

- **Layer 1 merges alone.** No path charges a chain yet, and no setting exists. The stored queue
  pause changes one thing on its own: a Run that a host message started no longer starts a paused
  owner item when it completes. It ships with a changeset for that.
- **Layer 2f `send` is the switch.** No tool, route, or send can create a Chat-to-Chat message until
  it merges. It sits above layers 3 and 4, so the owner surfaces and the replies exist before a model
  can send a message. It also holds each page that the switch makes false or incomplete, the threat
  model, and the revision boundary, because those pages ship with the behavior.
- **Layer 2g `end-to-end` closes the issue.** It adds no production behavior. It holds the checks in a
  running stack (tasks 3.3 and 4.7), the three inherited scenarios of 2.6, and the pages `bash.md`,
  `wait.md`, and `SPEC.md`, which describe lower layers. It merges together with layer 2f.
- **Layer 2h `write-back` changes the relay rule of layers 4b and 4d.** Leo decided it on 2026-12-27, after
  the run with a live model (D13). It merges together with layers 2f and 2g.
- **No Chat-to-Chat message can exist before layer 2f.** Layers 2a to 4d can thus merge when each is
  approved, in the order of the stack. Two of them have an effect that an owner or an operator can
  see on its own: layer 2e ships the setting `runs.maxWritesPerChain`, and layer 3 shows the notice
  of a settled background job while its Run is live.
- **Two decisions of the owner gated layer 2f**: Q36 and Q37 on the issue. Leo settled both on
  2026-12-25. The monitor gap is accepted (OQ1 of `design.md`), and a Workspace pin does not stop a
  message (T14).

The first plan had one layer 2. Layer 1 measured about 2.5 times its estimate, so layer 2 is split
into eight review layers (2a to 2h), each near the review target, and layer 4 is split into four (4a to 4d). The split is for review only. The parts stay
one safety unit: admission, the authority of the started Run, the eligibility of a message for a
live Run, the count, and the isolation tests are complete before layer 2f, the switch, merges.

| Layer | Tasks                                                                                                                                                                      |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2a    | 2.1, 2.8, 2.9                                                                                                                                                              |
| 2b    | 2.4, 2.5, the three membership requirements of 2.7, and the four requirements of 2.6 for a Chat with no live Run                                                           |
| 2c    | the requirements of 2.6 on what a live Run takes at a step boundary and on a taken message that returns                                                                    |
| 2d    | the requirements of 2.6 on the worker signal and the wake, with their `run-steering`, `durable-runs`, `bash-execution`, `background-jobs`, and `tool-calling` requirements |
| 2e    | 2.2 without the tool path, and the other requirements of 2.7. The deliveries API of 2.10 moves to layer 3                                                                  |
| 3     | the deliveries API of 2.10, 3.1, 3.2                                                                                                                                       |
| 4a    | 4.5 without the line on what occurs without a write, and 4.6 without the notice of a dropped relay                                                                         |
| 4b    | the worker of 4.1, 4.2, and 4.3, and the Run event of 4.4                                                                                                                  |
| 4c    | the history field of the event of 4.4, and the web notice and the tests of the public view for the dropped notice of 4.6                                                   |
| 4d    | the job of 4.1, which also finishes 4.2, 4.3, and 4.4, and the line of 4.5                                                                                                 |
| 2f    | the tool path of 2.2, 2.3, the `write` result and the `write` row of 2.10, 2.11, 2.12, and 2.13 without the pages of layer 2g                                              |
| 2g    | the three inherited scenarios of 2.6, the three pages of 2.13, 3.3, 4.7                                                                                                    |
| 2h    | 2.14, 2.15, 2.16                                                                                                                                                           |

A task box is ticked in the layer that completes its last requirement.

Create, publish, and rebase each layer with `$gh-stack`. Implement each layer with
`$openspec-apply-change`. Layer 1 creates `.changeset/chat-to-chat-messaging.md`, and layers 2e, 3,
and 2f amend it.

Each task below names the requirements that it verifies. A task verifies a requirement when a test
for each scenario of that requirement passes. Requirement names are from
`specs/chat-messaging/spec.md` unless a capability name comes first.

## 1. `chat-to-chat-messaging/foundations`

- [x] 1.1 Add the `write_chains` table with forced RLS and an owner policy, `runs.write_chain_id` with its default, and `chat_deliveries.write_chain_id` (design D6). Verify that `pnpm db:generate` then reports no schema changes and that `pnpm --filter api db:check` passes.
- [x] 1.2 Add the chain store: the one-statement charge with a limit argument, and removal with the last Run or item that holds the chain id (D6). Verify with database tests of the store: two parallel first charges of one chain give the count 2, two charges at one below the limit give exactly one success, and a chain row stays while another Run holds its id.
- [x] 1.3 Verify isolation in the database.
  - "A write chain belongs to one owner"
- [x] 1.4 Store the queue pause on the Chat: set it whenever a Run ends while owner items are pending and none of them starts a Run, clear it on each act of the owner, read it in promotion, and report it in the deliveries API (design D2). The migration sets it for each Chat that is paused today. Prove the completed-Run scenarios through a job-notice Run on a queue that a promotion paused, because no Chat-to-Chat message exists in this layer. Regenerate the OpenAPI document and the web client, and verify OpenAPI lint and a clean second generation. Verify that `pnpm db:generate` reports no schema changes.
  - `run-steering`: "The queue pauses after a Run that does not complete"
  - `run-steering`: "Queue items start one Run each after a completed Run"
- [x] 1.5 Label the queue as paused from the stored state in the web client. Verify with stories. Update the queue pause paragraph of `SPEC.md`, and add `.changeset/chat-to-chat-messaging.md`.
  - `run-steering`: "The transcript shows delivered messages and interrupts"

## 2. Layers 2a to 2h: `message-item`, `message-runs`, `live-delivery`, `live-signals`, `chat-writer`, `send`, `end-to-end`, `write-back`

A box is ticked when each scenario of its requirements has a passing test at the writer or below. The
writer calls the same admission (`MessageRunService.admit`) as the tests of the layers below it, so
layer 2e does not repeat their scenarios. The repeats through the `write` tool belong to layer 2f. They
keep open only the tasks that own the tool path: 2.2, 2.3, 2.10, 2.11, and 2.12.

- [x] 2.1 Accept the producer kind `chat` and the mode `chat` on pending items, with the columns for the body, the kind, the title, and the source Run (D1). Verify that `pnpm db:generate` reports no schema changes.
      Layer 2a proves these scenarios with rows stored through the repository that the admission of the writer calls. Layer 2f repeats the main path through `write`.
  - `run-steering`: "A pending item records a producer and a sender"
  - "Only a Chat write, a fallback relay, or a failure notice creates a chat item"
- [x] 2.2 Before the writer is reachable, settle OQ1 of the design. Add the Chat writer as a service in `runs/chat-messages/`, with the refusals of D9 in their order and the native attempt of the write. The negative isolation scenarios run in the API integration suite.
      Layer 2e proves the nine `chat-messaging` requirements through the writer, which no tool reaches. Its proof of "A worker fails after the write commits" ends at the claim of the redelivered attempt. Layer 2f routes the suite of the writer through the `write` tool, which repeats those scenarios. It settles that Run in the model loop, and adds the two requirements of `conversation-reads` and `native-file-tools`.
  - "Write sends a Chat-to-Chat message"
  - "Only a whole-Chat locator names a recipient Chat"
  - "Write refuses arguments that have no meaning for a Chat"
  - "The recipient Chat belongs to the owner of the source Run"
  - "A Run cannot write to its own Chat"
  - "An archived Chat gets no Chat-to-Chat message"
  - "A Chat without an owner-accepted mode gets no Chat-to-Chat message"
  - "Only the current attempt of a live Run sends a written message"
  - "A Chat write is not repeated after a worker failure"
  - `conversation-reads`: "Chat locators do not admit edits or implicit imports"
  - `native-file-tools`: "Chat locators route to the owner datastore before Machine resolution"
- [x] 2.3 Authorize a Chat write on its canonical locator.
  - `tool-call-permissions`: "Chat writes match the canonical Chat locator"
- [x] 2.4 Select the mode of a message-started Run (D3).
      Layer 2b proves these scenarios through the admission service that the writer calls. Layer 2e adds the refusal with `unavailable` that "A disabled mode falls to a lower enabled mode" requires, which completes this task. Layer 2f repeats the main path through `write`.
  - "The owner-accepted mode comes from Runs that the owner started"
  - "A message-started Run takes the lower of two modes"
  - "A disabled mode falls to a lower enabled mode"
  - "A pending message that cannot start a Run stays pending"
- [x] 2.5 Start the Run through the host-Run path with origin `agent` and the bindings of the recipient Chat (D4). Verify with integration tests.
      Layer 2b proves these scenarios through the admission service that the writer calls. Layer 2c finishes "A job notice starts its Run before a message does" with the message that joins the job-notice Run. Layer 2e adds the write chain charge and the error of a failed start ("The start of a message-started Run is atomic"), which completes this task. Layer 2f repeats the main path through `write`.
  - "A message to a Chat with no live Run starts a Run"
  - "A message-started Run takes the pending notices of its Chat"
  - "A job notice starts its Run before a message does"
  - "The start of a message-started Run is atomic"
  - "A message-started Run uses the bindings of the recipient Chat"
  - `model-failover`: "Every Run records its origin"
- [x] 2.6 Deliver by the oldest eligible prefix wherever a pending steer of the owner is delivered, with the worker signal and the wake of D2. Start a Run for a pending message in the three places of D2, and return a taken item that a Run did not dispatch.
      Layer 2b finishes the four requirements for a Chat with no live Run, except one scenario. Layer 2c finishes "The owner starts a Run later", because it needs the eligibility of a message at a send.
      Layer 2c also finishes the order, the three conditions, the shared message of a boundary, the return of a message, `run.delivered`, and the final answer. It proves "A message arrives during a quota wait" for a message that sends no signal.
      Layer 2d finishes the worker signal, the wake, and the withdrawal, with "A message arrives during a foreground command", "A message wakes a Run that waits on a job", and "The owner withdraws the message that held another". It also proves that a compaction Run and a quota wait get no signal, and that a stuck Run keeps its status.
      Layer 2e adds the delivery `queued` in the result of the writer ("A compaction Run leaves a message pending"). Layer 2f repeats the main path through `write`.
      Layer 2g proves the three scenarios that this change copies from the shipped specs and that had no test: "A steer reaches a dedicated worker" (`runs/chat-message-signal.integration.test.ts`, with the same proof for a message that another worker writes), "Monitor progress does not promote a foreground tool call" (`runs/bash-monitor.integration.test.ts`), and "Output from before the move is kept" (`runs/run-yield.integration.test.ts`).
  - "Chat-to-Chat messages reach a Chat in the order of their writes"
  - "A message is eligible for a Run under three conditions"
  - "A message joins a Run only if it cannot raise authority"
  - "The messages of one step boundary share one message"
  - "A message that joins a Run does not change that Run"
  - "An eligible message acts on a live Run as an owner steer does"
  - "A message can become eligible after its write"
  - "A compaction Run takes no Chat-to-Chat message"
  - "A message that is not eligible has no effect on a live Run"
  - "A message does not end a Run of the recipient Chat"
  - "A message that a Run took but did not send returns to pending"
  - "A pending message starts a Run after a completed Run"
  - "A pending message waits after a Run that does not complete"
  - "A later message releases older pending messages"
  - "A message-started Run leaves a paused queue paused"
  - `run-steering`: "A delivered message is a Run event"
  - `run-steering`: "A pending item at the final answer continues the Run"
  - `run-steering`: "A steer and a notice signal the worker"
  - `durable-runs`: "A Run starts to wait only when nothing is pending"
  - `durable-runs`: "One waker resumes a Run that waits"
  - `bash-execution`: "A foreground host command moves to the background"
  - `background-jobs`: "A wait ends early without a settlement"
  - `tool-calling`: "A tool can yield to a steer"
- [x] 2.7 Set chain membership on each Run start path, reset it when an owner steer or interrupt reaches a Run, charge each accepted write, and refuse at `runs.maxWritesPerChain` (D6, D12). Add the setting to the configuration schema, the defaults, and the example configuration.
      Layer 2b finishes the membership of each Run. Layer 2e adds the charge, and with it the count halves of "The owner steers a Run at a count of 40", "Two jobs of a Run that sent nothing share its write chain", and "Two Chats share one write chain".
  - "Each Run is on one write chain"
  - "An action of the owner starts a new write chain"
  - "A Run that a message or a job starts joins a write chain"
  - "Each message is charged to the write chain of its source Run"
  - "The write chain limit refuses a write"
  - "The limit refusal tells the model to stop"
  - "The count of a write chain outlives a Chat"
  - `instance-config`: "The write chain limit is an operator setting"
- [x] 2.8 Add the `chat-message` producer, its packaged template for a written message, the body rule, and the title rule (D7). Check the wording with `$prompt-review`.
  - "A Chat-to-Chat message reaches the model as one context item"
  - "A follow-up Run authors the item that the first Run did not send"
  - "The context item records its message as separate fields"
  - "The context item names the sender Chat"
  - "The context item shows the title of the sender Chat as a label"
  - "The context item states that a body has no authority of the owner"
  - "The context item of a written message is a request"
  - "The context item states its precedence without the system prompt"
  - "The body has a boundary of its own"
  - "The context item tells the model how to write to the sender Chat"
  - `context-injection`: "Co-occurring items have a total author-time order"
- [x] 2.9 Store a long body as an artifact of the recipient Chat (D8).
      Layer 2a proves these scenarios with rows stored through the repository that the admission of the writer calls. Layer 2f repeats the main path through `write`.
  - "A long written message is bounded as a tool result is"
  - "A body artifact needs a way to read it"
- [x] 2.10 Return the delivery in the `write` result, render it in the `write` row of the web, and list and withdraw a pending message through the deliveries API (D10). Regenerate the OpenAPI document and the web client, and verify OpenAPI lint and a clean second generation.
      Layer 2e proves "The write result names the delivery" through the writer. Layer 2f repeats it through `write`. Layer 3 adds the deliveries API and proves "The owner lists and withdraws a pending message".
  - "The write result names the delivery"
  - "The owner lists and withdraws a pending message"
  - `native-file-tools`: "A write result carries no content"
  - `tool-result-rendering`: "A write renders one status line"
- [x] 2.11 Verify Stop, deletion, the public view, and a follow-up Run on a message-started turn.
      Layer 3 proves "A Chat-to-Chat message stays out of the public view" with stored rows. Layer 2f proves the scenarios through `write`, with two exceptions. "A steered message rides an owner message" stays with the stored rows of layer 3, because the public projection reads stored parts and cannot see what made them. "A Continue after a host-started Run failed" has no Chat-to-Chat message: a job notice starts that Run, and its test is "admits Continue from a real host-started senderless Run" in `runs/held-job-notices.integration.test.ts`.
  - "A Stop ends one Run only"
  - "The deletion of a Chat changes only that Chat"
  - "A Chat-to-Chat message stays out of the public view"
  - `turn-actions`: "A turn that a host message started accepts follow-up Runs"
- [x] 2.12 Update the packaged `write` description and the packaged system prompt. Verify with the tool-description test and one integration test in which the recipient writes back.
  - "The write description names Chat locators"
  - "A Run writes to the sender Chat with an ordinary write"
  - `context-injection`: "The envelope states its own provenance and an operator cannot remove it"
- [x] 2.13 Update the documentation and amend the changeset. Verify `pnpm lint:markdown`.
      Layer 2f finishes each page below, except `bash.md`, `wait.md`, and `SPEC.md`. Layer 2g finishes those three.
  - `docs/product/glossary.md`: Chat-to-Chat message, written message, fallback relay, failure notice, write chain, sender Chat, recipient Chat, source Run, and owner-accepted mode. Revise "Delivery" and "Pending item", which name only the owner and job notices, and "Native attempt", which names only file and shell changes.
  - `docs/product/reference/tools/write.md`, `docs/product/reference/tools/index.md`, `docs/product/reference/tools/read.md`, `docs/product/reference/locators/chat.md`, and `docs/product/reference/locators/index.md`.
  - A new `docs/product/operator/chat-messaging.md` with an entry in the operator index: the limit, the reject clause for a `default` Run, and the fact that `bypass` skips it.
  - `docs/product/operator/native-files.md`, which says that `write` refuses the scheme.
  - `docs/product/operator/tool-call-permissions.md`, which matches a Chat locator for reads only.
  - `docs/product/reference/mutation-recovery.md`, which describes an unknown outcome only for a file or a Machine.
  - `docs/product/reference/tools/bash.md` and `docs/product/reference/tools/wait.md`, which name only a steer, an interrupt, and a job notice as what ends a foreground command or a wait.
  - `SPEC.md`: the paragraph on what wakes a Run that waits.
  - `docs/product/operator/scaling.md`: the revision boundary of this layer, with its rollout and rollback steps (design, "Revision boundary").
  - `docs/product/threat-model.md`: a passage on writes between Chats (design T10 to T12).

- [x] 2.14 Record on a written message if it is a write back, in the transaction of the write (D13). Verify that `pnpm db:generate` reports no schema changes.
  - "A write back is the answer to a written message"
  - "A message that can be a new request is a first message"
  - "Stead records a write back at the write"
- [x] 2.15 Send no fallback relay for a Run that a write back started, keep its failure notice, and say so in the context item. This layer changes the scenarios of 4.2, 4.3, and 4.5 that a write back reaches.
  - "Some Runs send no fallback relay"
  - "A failure notice tells the sender Chat that the Run ended"
  - "The context item says what occurs without a write"
- [x] 2.16 State the rule in the `write` description, the reference and operator pages, the glossary, and the changeset. Change the browser cases of 3.3 and 4.7, which had a relay after a write back.
  - "The write description names Chat locators"
  - "The write description says how an answer arrives"

## 3. `chat-to-chat-messaging/owner-surfaces`

- [x] 3.1 Render a delivered written message as a transcript notice (D11). Verify with stories.
  - "The transcript shows a Chat-to-Chat message as a notice"
  - "The web client renders the body and the title as plain text"
- [x] 3.2 Show a pending Chat-to-Chat message in the pending list. Verify with a story for the row and its withdrawal.
  - "The pending list shows a Chat-to-Chat message"
- [x] 3.3 Verify the feature in a running stack: a Run of one Chat writes to another, the recipient acts on it and writes back, and both transcripts show the notices. Amend the changeset.
      Layer 2g proved it in the browser: `e2e/web/chat/chat-messaging.spec.ts`, "a Run writes to another Chat, which writes back". Layer 2h rewrote the case for D13, so CI on layer 2h is the proof.
      A run with a live model on 2026-12-27 (DeepSeek V4.1 Flash, 15 exchanges and one refusal, not in CI) held every bound. Before the
      `write` description said how an answer returns, the sender read the other Chat to wait in 3 of 6 exchanges and
      looked up its own Chat id in 2 of 2. After that change: 1 of 9 and 0 of 4.

## 4. `chat-to-chat-messaging/replies`

- [x] 4.1 Enqueue one job in the settlement transaction for a Run of a message-started turn, and deliver from its worker with the unique key on the written message and the kind (D5). Verify with a test that a second run of the worker sends nothing more.
      Layer 4b finishes the queue and the worker with the unique key. Layer 4d finishes the job in the settlement transaction.
- [x] 4.2 Send the fallback relay with its guards.
      Layer 4b proves the scenarios through the service that the worker calls. Layer 4a proves the `read` of the reply in "A long final reply names its message". Layer 4d finishes the task with the job that the end of the Run enqueues.
  - "The fallback relay sends the final reply one time"
  - "Some Runs send no fallback relay"
  - "A fallback relay holds only the visible text of the final reply"
  - "A fallback relay and a failure notice follow the rules of a written message"
- [x] 4.3 Send the failure notice, and apply both kinds to a follow-up Run.
      Layer 4b proves the scenarios through the service that the worker calls, with a Run that has not ended in place of a quota wait. Layer 4d finishes the task with the job, and with no job at a quota wait.
  - "A failure notice tells the sender Chat that the Run ended"
  - "A Run that waits sends nothing"
  - "A follow-up Run continues the turn of its written message"
- [x] 4.4 Record a dropped relay or notice as a Run event.
      Layer 4b records the event with each reason through the service that the worker calls. Layer 4c gives it to the owner in the history of the Chat. Layer 4d finishes the task with the job that the end of the Run enqueues.
  - "A relay or a notice that Stead cannot send is recorded"
  - "The end of a Run that frees its Chat does not wait for a relay or a notice"
- [x] 4.5 Add the templates for a fallback relay and a failure notice, and the line that says what occurs without a write. Check the wording with `$prompt-review`.
      Layer 4a finishes the two templates. Layer 4d finishes the line on what occurs without a write.
  - "The context item of a fallback relay is information"
  - "The context item of a failure notice has no body"
  - "The context item says what occurs without a write"
- [x] 4.6 Render the three notices in the transcript. Verify with stories.
      Layer 4a finishes the notices of a delivered relay and a delivered failure notice, with their pending rows. Layer 4c finishes the notice of a relay or a notice that Stead dropped. Layer 4b stores its Run event.
  - "The transcript shows a fallback relay and a failure notice"
  - "The transcript shows a relay or a notice that Stead dropped"
- [x] 4.7 Verify two Chats in a running stack with a limit of 4: the exchange stops with a refused write, and the transcript shows the dropped relay. Update the Run event families in `SPEC.md`. Amend the changeset. Verify `pnpm lint:markdown`.
      Layer 2g proved it in the browser: `e2e/web/chat/chat-messaging.spec.ts`, "the write chain limit stops an exchange". Layer 2h rewrote the case for D13, so CI on layer 2h is the proof.

## 5. `chat-to-chat-messaging/finalize`

Create this layer with `$gh-stack` before `$openspec-sync-specs` writes, and only after the layers
above are published and their CI is green.

- [x] 5.1 Run `$openspec-sync-specs`, and set `spec` in the frontmatter of the changed reference pages. Verify `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`.
      The main specs hold each delta requirement of the 14 capabilities unchanged, and both validations exit 0. `write.md`, `chat.md`, and `mutation-recovery.md` name `chat-messaging` in `spec`.
- [x] 5.2 Check the synced `conversation-reads`, `native-file-tools`, `run-steering`, `durable-runs`, and `context-injection` text against each other and against `chat-messaging` for one meaning of each term.
      The check corrected two statements in the deltas and the main specs: the body of a `chat` item, and the targets of `write`. The same pass corrected two statements that the review of the proposal had found: the settings of a Run that the host starts, and the start after a compaction Run. It also gave "write back" and "idle Chat" one meaning each, and corrected the title about the source of a `chat` item.
- [x] 5.3 Confirm archive readiness from GitHub: approval of the proposal, and CI, reviews, and threads of each layer.
      CI, reviews, and threads are confirmed. The approval of the proposal is not confirmed, as the last sentences say.
      Read from GitHub on 2026-12-28. The 15 pull requests #2480, #2481, #2483, #2487 to #2495, #2497, #2498, and #2500
      are ready, mergeable, and green at their heads. No review thread is open on 14 of them. #2480 has two open
      threads, which commit `d857e0a930` of this layer answers. Both were answered and resolved after its publication.
      CodeRabbit reviewed each pull request except #2481, where it reached its limit. Codex skipped #2480 to #2498
      at its usage limit, and it reviewed #2500 with no finding. The approval of the proposal is not on GitHub: #2480 has no comment of Leo that names the
      approved revision. Leo ordered this layer with its archive in the working session on 2026-12-27. The merge
      waits for his comment.

Archive movement follows the tasks above. The finalize draft, its self-review, and its review loop
follow the archive.
