## Delivery graph

Serves [#1903](https://github.com/usestead/stead/issues/1903). The feature has no cutover
sub-issues: the layers below reference the issue, and the last implementation layer closes it.
No implementation branch exists before Leo approves the proposal.

```text
master <- chat-to-chat-messaging/proposal
       <- chat-to-chat-messaging/write-chain
       <- chat-to-chat-messaging/send
       <- chat-to-chat-messaging/owner-surfaces
       <- chat-to-chat-messaging/replies
       <- chat-to-chat-messaging/finalize
```

| Layer | Branch                                  | Parent                                  | Owns                                                                                 | Authored estimate | Closes              |
| ----- | --------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------ | ----------------: | ------------------- |
| 1     | `chat-to-chat-messaging/write-chain`    | `chat-to-chat-messaging/proposal`       | The write chain table, RLS, chain membership of every Run start path, and the limit  |              ~700 | none (`Refs #1903`) |
| 2     | `chat-to-chat-messaging/send`           | `chat-to-chat-messaging/write-chain`    | `write` on a Chat locator, delivery, the message-started Run, the context item, docs |            ~2,300 | none (`Refs #1903`) |
| 3     | `chat-to-chat-messaging/owner-surfaces` | `chat-to-chat-messaging/send`           | The transcript notice and the pending list row                                       |              ~800 | none (`Refs #1903`) |
| 4     | `chat-to-chat-messaging/replies`        | `chat-to-chat-messaging/owner-surfaces` | The fallback relay, the failure notice, dropped events, and their notices            |            ~1,500 | `Closes #1903`      |
| F     | `chat-to-chat-messaging/finalize`       | `chat-to-chat-messaging/replies`        | Spec sync, task records, and archive                                                 |       ~0 authored | none                |

The layers are one linear stack, because each reads what the layer below adds.

- **Layer 1 merges alone.** It exposes nothing: no path sends a message yet.
- **Layers 2 and 3 merge together.** After layer 2 alone, a message starts a Run that the transcript
  does not explain. Layer 2 is the first layer that lets one Run start another, and the write chain
  limit of layer 1 is already below it.
- **Layer 4 merges alone.** Until it merges, replies are explicit only, and the context item makes
  no statement about a missing reply.

Layer 2 is over the review target. Its parts are one safety unit: admission, the authority of the
started Run, the count, and the isolation tests cannot merge apart.

Create, publish, and rebase each layer with `$gh-stack`. Implement each layer with
`$openspec-apply-change`. Layer 2 creates `.changeset/chat-to-chat-messaging.md`, and layers 3 and 4
amend it. Scenario names in quotes below are in `specs/chat-messaging/spec.md` unless a task names
another capability.

## 1. `chat-to-chat-messaging/write-chain`

- [ ] 1.1 Add the `write_chains` table with forced RLS and an owner policy, and `runs.write_chain_id` (design D6). Verify that `pnpm db:generate` then reports no schema changes and that `pnpm --filter api db:check` passes.
- [ ] 1.2 Add the chain store: create on first need, the atomic charge with the limit, and removal with the last Run or pending item that names the chain (D6). Verify with database tests for "Two writes race for the last place", "A refused write is not counted", and "The owner deletes one Chat of a write chain".
- [ ] 1.3 Set chain membership on each Run start path: owner send, Continue, Regenerate, owner queue item, `/compact`, job notice, and monitor, and reset it when an owner steer or interrupt reaches a Run (D6). Verify with tests for "The owner steers a Run at a count of 40", "A Continue starts a new write chain", and "A job-notice Run stays on the write chain".
- [ ] 1.4 Add `runs.maxWritesPerChain` to the configuration schema, the defaults, and the example configuration (D12). Verify with the config loader tests for the four scenarios of "The write chain limit is an operator setting" in `instance-config`.
- [ ] 1.5 Verify isolation in the database: "Another owner reads no write chain" and "A transaction without an identity reads nothing".

## 2. `chat-to-chat-messaging/send`

- [ ] 2.1 Accept the producer kind `chat` on pending items (D1). Verify with a test for "A chat item names its sender Chat" in `run-steering`, and that `pnpm db:generate` reports no schema changes.
- [ ] 2.2 Add the Chat writer beside the Chat reader, with the refusals of D9 in their order. Verify with tests for each scenario of "Write sends a Chat-to-Chat message", "Only a whole-Chat locator names a recipient Chat", "Write refuses arguments that have no meaning for a Chat", "A Run cannot write to its own Chat", "An archived Chat gets no Chat-to-Chat message", and "A Chat without an owner-accepted mode gets no Chat-to-Chat message".
- [ ] 2.3 Authorize a Chat write on its canonical locator. Verify with tests for the four scenarios of "Chat writes match the canonical Chat locator" in `tool-call-permissions`.
- [ ] 2.4 Select the mode of a message-started Run (D3). Verify with tests for the four scenarios of "A message-started Run takes the lower of two modes", both scenarios of "A disabled mode falls to a lower enabled mode", and "A message-started Run does not change the owner-accepted mode".
- [ ] 2.5 Start the Run through the host-Run path with origin `agent` and the bindings of the recipient Chat (D4). Verify with integration tests for the three scenarios of "A message to a Chat with no live Run starts a Run", "A failed enqueue leaves no trace", "The sender Chat has another Workspace", and "A Chat-to-Chat message starts an agent Run" in `model-failover`.
- [ ] 2.6 Deliver by the oldest eligible prefix at the first user message and at each step boundary, and start a Run for a pending message in the places of D2. Verify with tests for the scenarios of the six delivery requirements, from "Two messages from one sender Chat keep their order" to "Round 4 releases round 3".
- [ ] 2.7 Charge each accepted write to the write chain and refuse at the limit (D6). Verify with tests for "Two Chats share one write chain", "The write after the limit is refused", and "The operator disables the limit".
- [ ] 2.8 Add the `chat-message` producer, its packaged template for a written message, the body rule, and the title rule (D7). Check the wording with `$prompt-review`. Verify with tests for the scenarios of the eight item requirements from "A Chat-to-Chat message reaches the model as one context item" to "The context item tells the model how to reply", except the long body of task 2.9, and for "A Chat-to-Chat message follows a monitor notice" in `context-injection`.
- [ ] 2.9 Store a long body as an artifact of the recipient Chat (D8). Verify with tests for "A long body gets an artifact in the recipient Chat" and "The sender Chat cannot read the artifact".
- [ ] 2.10 Return the delivery in the `write` result, and list and withdraw a pending message through the deliveries API (D10). Verify with tests for the three result scenarios, "The owner withdraws a pending message", and "Another owner sees no pending message". Regenerate the OpenAPI document and the web client, and verify OpenAPI lint and a clean second generation.
- [ ] 2.11 Verify the negative isolation cases together in the API integration suite: "A Chat of another owner looks like no Chat", "A deleted Chat looks like no Chat", "An archived Chat of another owner still looks like no Chat", and "Bypass does not open another owner".
- [ ] 2.12 Verify Stop and deletion: "The owner stops one of two Chats", "A Chat with a pending message is deleted", "A Stop leaves a message pending", and both public-view scenarios.
- [ ] 2.13 Update the packaged `write` description and the packaged system prompt. Verify with the tool-description test, "The model reads the description", and "The packaged prompt names a message from another Chat" in `context-injection`.
- [ ] 2.14 Update the product documentation: the four glossary terms and the "Pending item" entry, `reference/tools/write.md`, `reference/locators/chat.md` and the locator index, the operator page for the limit and the reject clause, and a threat-model passage on writes between Chats (design T10). Add `.changeset/chat-to-chat-messaging.md`. Verify `pnpm lint:markdown`.

## 3. `chat-to-chat-messaging/owner-surfaces`

- [ ] 3.1 Render a delivered written message as a transcript notice with the sender's title as a link and the body expandable (D11). Verify with stories for "The owner reads a request in the recipient Chat" and "A body holds markup".
- [ ] 3.2 Show a pending Chat-to-Chat message in the pending list with its sender and a withdraw action. Verify with a story for the row and its withdrawal.
- [ ] 3.3 Verify the feature in a running stack: a Run of one Chat writes to another, the recipient acts on it and writes back, and both transcripts show the notices. Amend the changeset.

## 4. `chat-to-chat-messaging/replies`

- [ ] 4.1 Enqueue one job in the settlement transaction for a Run that a written message started, and deliver from its worker (D5). Verify with tests that a second run of the worker sends nothing more.
- [ ] 4.2 Send the fallback relay with its guards. Verify with tests for both scenarios of "The fallback relay sends the final Reply one time", both of "Some Runs send no fallback relay", "The final Reply used tools", and "A relay starts a Run in an idle Chat".
- [ ] 4.3 Send the failure notice. Verify with tests for the three scenarios of "A failure notice tells the sender Chat that the Run ended" and "A Run waits on a usage limit".
- [ ] 4.4 Record a dropped relay or notice as a Run event. Verify with tests for "The limit drops a relay" and "The sender Chat was deleted".
- [ ] 4.5 Add the templates for a fallback relay and a failure notice, and the lines that say what occurs without a reply. Check the wording with `$prompt-review`. Verify with tests for "A relay reaches the Chat that wrote first", "A notice names the status", "A message that started the Run", and "A message that joined a live Run".
- [ ] 4.6 Render the three notices in the transcript. Verify with stories for "A failure notice has no body to expand", a fallback relay, and "The limit dropped a relay".
- [ ] 4.7 Verify two Chats in a running stack with a limit of 4: the exchange stops with a refused write, and the transcript shows the dropped relay. Update the reference pages and amend the changeset. Verify `pnpm lint:markdown`.

## 5. `chat-to-chat-messaging/finalize`

Create this layer with `$gh-stack` before `$openspec-sync-specs` writes, and only after the layers
above are published and their CI is green.

- [ ] 5.1 Run `$openspec-sync-specs`, and set `spec` in the frontmatter of the changed reference pages. Verify `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`.
- [ ] 5.2 Check the synced `conversation-reads`, `native-file-tools`, and `context-injection` text against each other and against `chat-messaging` for one meaning of each term.
- [ ] 5.3 Confirm archive readiness from GitHub: approval of the proposal, and CI, reviews, and threads of each layer.

Archive movement follows the tasks above. The finalize draft, its self-review, and its review loop
follow the archive.
