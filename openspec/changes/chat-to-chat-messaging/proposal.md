## Why

An owner's Chats cannot talk to each other. A Chat that coordinates work, or one that holds a long
technical discussion with another, has no way to hand over a request or to get a result back. The
owner carries each message by hand. [#1903](https://github.com/usestead/stead/issues/1903) asks for
one mechanism that ordinary Chats use today and that subagents reuse later: a Run writes into
another Chat of the same owner.

## What Changes

- `write` accepts a whole-Chat locator, `chat://<uuid>`. The call sends its `content` as one
  **Chat-to-Chat message** to that Chat. Today both `conversation-reads` and `native-file-tools`
  refuse this call with `unsupported_operation`.
- The message reaches the recipient as one host-authored context item, never as a user message. The
  item names the sender Chat, holds the body in a `<chat-message>` element, and says what authority
  the message has: a request to act on within the recipient's own permissions.
- Delivery depends on the recipient Chat:
  - with no live Run and nothing else pending, the message starts a Run there, whatever the status
    of the latest Run;
  - with a live Run, the message joins it at the next step boundary, but only when the writer's
    permission mode is not lower than the mode of that Run;
  - otherwise it stays pending and starts its own Run later.
- A Run that a message starts takes the lower of two permission modes: the writer's, and the mode
  that the owner last accepted in the recipient Chat. It uses the recipient's Workspace, executor,
  model, and effort, and it records origin `agent`.
- The recipient writes back with `write` on the sender's locator. Two host-made kinds cover the
  silent cases:
  - a **fallback relay** sends the final reply once when a message-started turn never wrote back;
  - a **failure notice** tells the sender that the Run ended `failed` or `expired`.
- A **write chain** bounds the exchange. Every accepted write, fallback relay, and failure notice
  that one owner action led to adds one to a count that spans Chats. At
  `runs.maxWritesPerChain`, default 100, a write is refused as a tool observation.
- The owner sees each message as a notice row in the recipient's transcript, with the sender's title
  as a link and the body expandable. Pending messages appear in the pending list, and the owner can
  withdraw them.

## Decisions that the brief left open

The spec stage settled these with Leo on 2026-12-24. The
[decision comment](https://github.com/usestead/stead/issues/1903#issuecomment-8046448273) on the
issue holds each one with its reason.

- A write is refused when the recipient Chat has no Run that the owner started there. An empty Chat
  and a fresh fork are such Chats.
- Messages reach a recipient in the order of their writes. A later write to an idle Chat releases an
  older pending message, and the oldest starts the Run.
- Continue and Regenerate start a new write chain.
- A failure notice is sent also when the dead Run had already written to the sender.
- A fallback relay that the limit drops becomes a Run event that the owner sees. No model is told.
- The `write` result names the delivery: `started`, `steered`, or `queued`.
- A sender learns nothing while the Run it started waits on a usage limit.

## Decisions for the reviewer

Leo did not rule on these. Each has its reason in `design.md`.

Changes to a recorded decision:

- **The write-back line does not depend on the mode.** The loop-bound ticket says that the host
  omits the line "when the recipient may not write to the sender". `permission-modes` forbids a
  context item that reveals the mode or a policy decision. The line is present whenever `write` is
  offered, and a `read-only` recipient learns from the `permission_denied` result (D7).
- **A pending owner item holds every message to that Chat.** "Stop is an interrupt" says that a
  later write starts a Run in a stopped Chat. If the owner left a queue item there, the completion
  of that Run would start the owner's paused item. The message waits for the owner (D2).
- **A message does not wake a Run that waits and does not cut an open tool call.** An owner steer
  does both. A message reaches a Run at its next step boundary, so it can wait up to an hour behind
  a `wait`. A wake would modify `durable-runs` and `run-steering`, and it can follow in a later
  change (D2).
- **A `steered` message can still start its own Run.** An owner steer at the final answer continues
  the Run. A message that arrives after the last step boundary does not. It starts a Run when the
  first one completes, and the sender then gets a fallback relay (D2).
- **An eligible message waits behind an older one that is not eligible.** The loop-bound ticket
  steers a write whose mode is high enough. The order decision comes first here (D2).
- **A write is refused for a missing mode only when it must start a Run.** The decision comment says
  that with no enabled mode "the write is refused". A write to a Chat with a live Run is accepted,
  and it stays pending if no mode is available when its turn comes (D3).
- **A follow-up Run inherits the relay and the failure notice of its turn**, with one of each for
  one written message. The stored item promises the relay, and a Continue reads the same item. A
  Continue after an owner steer continues the owner's turn and sends nothing, although the stored
  item still promises the relay (D5).
- **A fallback relay names the reply's `chat://` locator and has no artifact.** The size decision
  put the rest of a long body behind `artifact://`. That holds for a written message (D5, D8).
- **The title sits on its own labelled line.** The rendered shape on
  [the framing ticket](https://github.com/usestead/stead/issues/2469#issuecomment-8039965732) put it
  in quotes inside a sentence, where a title could imitate the host's own words.
- **The dropped-relay notice is in the transcript.** The answer to Leo named Session details, which
  has no section for Run events today.

New decisions:

- **A worker failure after a Chat write fails the Run.** The write records a native attempt, and
  the shipped recovery settles the Run `outcome_unknown` and never asks the model again. The message
  stays delivered. A retry would send it twice, because the model's new call has a new id (D9).
- **A message-started Run takes the job notices that its Chat held.** After a Stop, a job notice
  starts no Run. The Run that a message starts takes them into its host message, as a Run that adds a
  user message does today. Its final reply then answers the message, and the fallback relay carries
  that. A pending notice does not keep a message from a start.
- **An empty final reply sends no fallback relay** and records no event.
- **The item mode is `chat`, not `notice`.** The shipped rules for a notice apply to every notice,
  and four of them are wrong for a message that a Run may not be allowed to take (D1).
- **One producer, one form.** Context item forms are a closed set of three, so every kind uses
  producer `chat-message` and form `notice`. The brief called the failure notice "a separate form".
- **A monitor-triggered Run begins a new write chain.** The settled chain rules name writes, relays,
  and job notices, and they do not name monitors. A monitor has its own wake allowance.
- **No change to `permission-modes`.** Its rule that a mode comes only from the sender's request
  already has two shipped exceptions, for job notices and monitors. This change adds a third in its
  own capability and derives the mode from two owner-accepted modes only.
- **Terms.** Leo chose "write chain". The change also names Chat-to-Chat message, with its kinds
  written message, fallback relay, and failure notice, and sender Chat, recipient Chat, source Run,
  and owner-accepted mode. All go into the glossary. The glossary's "reply" is the assistant
  message, so the specs say "write back" for a message to the sender.

## Non-goals

- **Recall.** `read` and `search` do not show a Chat-to-Chat message. In the recipient it is a
  context item, and in the sender it is a tool argument. Leo deferred this to
  [#2479](https://github.com/usestead/stead/issues/2479). This change stores the kind, the sender
  Chat, and the body as separate fields, so that change can index them.
- **A notice while a Run waits on a usage limit.** Leo wants it reconsidered after use.
- **A wake or a tool cut for a message**, as listed above.
- **A Stop that ends a whole write chain.** Stop cancels one Run. The second stage belongs to
  [What the second stage of Stop cancels](https://github.com/usestead/stead/issues/2468).
- **Subagent lineage.** Stored parent and child relations, and a notice to a parent when the owner
  steers a child, belong to the subagent contract. Ordinary Chats have no parent.
- **An owner tool path.** The owner writes into a Chat with an ordinary send.
- **Messages to another owner, to a peer agent, or over A2A.**
- **A copy of the artifact in an owner fork.** A fork of the recipient keeps the inline part of a
  long body and loses the artifact, because the shipped fork rule copies only artifacts that tool
  parts name.
- **An operator switch for the feature.** A reject clause refuses a Chat write in a `default` Run.
  A `bypass` Run skips permission groups for every tool.

## Assumptions

- The shipped example configuration allows the whole `write` tool, so it already admits a Chat
  locator.
- A `read-only` Run cannot send, because that mode admits no `write`. It can receive. When the
  message started that Run, its final reply reaches the sender through the fallback relay.
- Owner MCP credentials serve `agent` Runs today (`mcp-oauth`), so a message-started Run has the
  owner's MCP servers.

## Capabilities

### New Capabilities

- `chat-messaging`: admission of `write` on a Chat locator, delivery and order, the authority of a
  message-started Run, the context item, the messages that Stead sends back, the write chain, and
  the owner surfaces.

### Modified Capabilities

- `conversation-reads`: "Chat locators do not admit mutations or implicit imports" is removed, and
  "Chat locators do not admit edits or implicit imports" replaces it. The validator does not let a
  modified requirement drop the scenario "A Chat write is still unavailable".
- `native-file-tools`: "Chat locators route to the owner datastore before Machine resolution" sends
  `write` to `chat-messaging`, and "A write result carries no content" gains the result of a Chat
  write.
- `tool-result-rendering`: "A write renders one status line" gains the line of a Chat write.
- `run-steering`: "A pending item records a producer and a sender" accepts the producer kind `chat`
  with its own mode, "The queue pauses after a Run that does not complete" names the one exception,
  and "A delivered message is a Run event" gains the cause `chat`.
- `turn-actions`: "A turn that a host message started accepts follow-up Runs" keeps every context
  item of the host message, not only `job` items.
- `model-failover`: "Every Run records its origin" names the Run that a Chat-to-Chat message starts.
- `context-injection`: the producer order gains `chat-message`, and the packaged prompt names a
  reminder that carries a message from another Chat.
- `tool-call-permissions`: one added requirement, for the canonical locator of a Chat write.
- `instance-config`: one added requirement, for `runs.maxWritesPerChain`.

The open change `tool-search` adds requirements to `context-injection`, `instance-config`, and
`tool-call-permissions`, and modifies "Recommended portable policy with explicit replacement". This
change touches none of its requirements. `prompt-sections` and `session-details-job-names` modify
other requirements.

## Impact

- `apps/api`: one tenant table for write chains under forced RLS, one column on `runs`, the producer
  kind and mode `chat` on `chat_deliveries` with its columns, the Chat writer beside the Chat
  reader, the start of a message-started Run, one queue job for relays and failure notices, one
  context producer with its packaged template, and the regenerated OpenAPI document and client.
- `apps/web`: one transcript notice, one row kind in the pending list, and one notice for a dropped
  relay.
- `packages/runtime-safety`: the body rule for the `<chat-message>` element.
- `docs/product`: the glossary, the `write` and `chat://` reference pages and their indexes, the
  mutation recovery page, a new operator page, the native-files operator page, and the threat
  model, which today has no passage on writes between Chats.
- `SPEC.md`: the queue pause paragraph and the list of Run event families.
- `apps/api/stead.config.jsonc.example`: the new limit, with its default.
- No new dependency.
