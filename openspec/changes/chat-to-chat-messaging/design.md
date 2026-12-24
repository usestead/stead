## Context

See `proposal.md` for the motivation. This file holds the current state that shapes the approach,
the decisions, and the threats. Paths are relative to `apps/api/src` unless they name another root.

What ships today:

- **The Chat reader refuses every mutation.** `tools/chat-read.ts:18` returns
  `unsupported_operation` before it parses the locator. One reader per scheme serves `read`, `edit`,
  and `write` (`tools/locator-reader.ts:50`), and the Chat feature registers it in
  `chats/chats.feature.ts`.
- **Host-authored pending items exist.** `chat_deliveries` holds producers `owner`, `job`, and
  `monitor` (`db/schema/chat-deliveries.ts:68`). A `job` or `monitor` row has mode `notice`. A notice
  is delivered at a step boundary as a steer is, and it carries a `sender_ref` and `settings`.
- **A host can start a Run.** `runs/job-notice-run.service.ts` stores a host message (a `user` row
  with no sender and no text part), creates the Run, marks the notices delivered, and enqueues the
  first queue job in one transaction (`startHostRun`, `createHostRun`).
- **The mode of a host-started Run is already derived.** A job-notice Run keeps the mode of the Run
  that started the job. A monitor Run takes the latest owner-chosen mode through `latestOwnerMode`
  (`runs/monitor-run.service.ts:393`) and maps `bypass` to `default`.
- **Run end has one common point.** `RunsRepository.markFinished` (`runs/runs-repository.ts:497`)
  returns undispatched job notices and pauses the queue in the settlement transaction. Only the main
  path then promotes the next owner queue item (`runs/queue-promotion.ts:74`).
- **The rail is a closed registry.** `CONTEXT_ITEM_RAIL` (`chats/context-item.ts:65`) lists each
  producer with its order. An unregistered producer renders nothing. Forms are `notice`, `snapshot`,
  and `checkpoint`.
- **An artifact is readable only in its own Chat** (`tool-artifacts`, "Artifacts belong to their
  Chat and its owner"). The Chat limit is a query predicate, and RLS checks the owner.
- **`runs.origin` is `owner` or `agent`.** No start path sets `agent` today. The code only copies it.
- **The Chat row lock is `FOR UPDATE`** (`chats/chats-repository.ts:702`), and that row is locked
  from two directions already.
- **Runs cascade with their Chat.** `runs.source_run_id` is the only Run-to-Run link, and it serves
  follow-up Runs.

## Goals / Non-Goals

**Goals:**

- One mechanism that ordinary Chats use now and that subagents reuse.
- No path by which a message raises authority, crosses an owner, or loops without a bound.
- Reuse of the pending item, the host message, the host-started Run, and the rail.

**Non-Goals:**

- A new delivery mode, a new context item form, or a new tool.
- A bus, a mailbox service, or a process-local queue. The pending item is the mailbox.
- Lineage columns for parent and child Chats.

## Decisions

### D1. A Chat-to-Chat message is a pending item with producer kind `chat`

The item has mode `notice`, the sender Chat as `sender_ref`, the body as its one part, and settings
that record the kind (`written`, `relay`, or `failure`), the source Run, the permission mode of that
Run, the write chain, and origin `agent`. A fallback relay and a failure notice are the same row
kind with another `kind` value, so one delivery path serves all three.

Why a `notice` and not a `queue` item: the shipped queue takes only owner items, stores each as a
user message with the owner as sender, and starts a Run with the item's own settings. A notice is
already host-authored, already delivered at a step boundary, and already able to start a host Run.
The brief's words "steer" and "queue" describe outcomes of this one row. The `write` result reports
those outcomes.

Alternative: a new table for messages between Chats. Rejected, because the owner's pending list,
withdrawal, the step-boundary delivery, and the fork rule would each need a second implementation.

### D2. Delivery is one rule: the oldest eligible prefix

A Run takes pending `chat` items in order, and it stops at the first one whose source mode is lower
than the mode of the Run. That prefix rule gives the order requirement and the authority requirement
together. `lockPendingBoundary` (`chats/chat-deliveries.repository.ts:238`) gains this filter. The
same filter applies when a Run adds its first user message.

A Run starts for the oldest pending `chat` item in three places:

- at the write, relay, or failure notice, when the recipient Chat has no live Run;
- in the settlement transaction of a `completed` Run, after owner queue promotion found nothing;
- after a compaction Run completes, where job notices are rechecked today.

After a Run that does not complete, nothing starts. The first of the three places releases the
backlog when a later message arrives, which is the answer to the order question.

One Run starts per item, not one Run for all pending items as job notices do. A Run that several
senders started would have several write chains and several relay recipients. The other pending
items still reach that Run at its first step boundary when they are eligible.

### D3. The mode is the lower of two owner-accepted modes

`latestOwnerMode` moves out of the monitor service and loses its `bypass` mapping for this caller.
The Chat writer compares it with the mode of the source Run, in the order `read-only`, `default`,
`bypass`, and then steps down to the highest enabled mode.

`permission-modes` says that a mode comes only from the request of the authenticated sender. Job
notices and monitors already derive a mode, each in its own capability. This change does the same.
Both inputs are modes that the owner accepted, and no tool argument selects a mode, so the scenario
"A model argument cannot select a mode" still holds.

A Chat with no owner-started Run has no ceiling, so the write is refused. A monitor leaves its
notice pending in the same case (`resource-monitoring`, "Automatic Runs use the last Owner-selected
mode").

### D4. The Run starts through the host-Run path

The Chat writer calls the shipped `createHostRun` path with the recipient Chat's stored model
selection, the mode of D3, and origin `agent`. The host message carries one `chat-message` context
item. The transaction locks the recipient Chat row, as job settlement does, so single-flight and the
archive check use the same lock.

The source Run's Chat is not locked. A `write` call runs outside its own Chat's lock, so two Chats
that write to each other each hold one Chat lock and wait only for the write chain row.

### D5. Relays and failure notices leave through a queue job

The settlement transaction holds the lock of the Chat whose Run ended. A relay must insert a row for
another Chat, and that insert takes a key-share lock on the other Chat row, which waits for a
`FOR UPDATE` holder. Two Chats that end at the same time and relay to each other would deadlock.

Settlement therefore enqueues one job inside its transaction (`job-queue`, "A producer may enqueue a
job inside its own transaction"). The job names the ended Run. Its worker runs the same code as a
written message, with one Chat lock. A unique key on the source Run and the kind makes the delivery
happen at most once across retries.

The relay guard reads recorded facts: the item that started the Run, its kind, and whether any
delivered or pending `chat` item from that Run names the sender Chat.

### D6. The write chain is a table of its own

`write_chains` holds `id`, `owner_user_id`, `count`, and `created_at`, under forced RLS with an owner
policy. `runs.write_chain_id` and the `chat` item's settings point at it. A row is created when a
second party must name the chain: at the first charge, or when a Run without a chain starts a
background job. A Run with no row is on a new chain with the count zero.

The charge is one statement, `UPDATE write_chains SET count = count + 1 WHERE id = $1 AND count <
$2 RETURNING count`. No returned row means the limit. With the limit disabled, the predicate is
dropped. This is the same shape as `chats.artifact_seq`.

An owner steer or interrupt sets `runs.write_chain_id` to null when it reaches the Run. A monitor Run
starts with null. The settled rules name writes, relays, and job notices as joins, and they do not
name monitors. A monitor has its own wake allowance (`runs/job-notices/monitor-wake-allowance.ts`).

Runs cascade with their Chat, so the count cannot live on a Run. The delete of a Chat removes, in
the same transaction, each chain that no remaining Run and no pending item names.

Alternative: a counter per Run pair, or a hop depth on the message. Rejected by the loop-bound
decision: Leo's Chats hold long discussions, and a per-chain count of writes is the unit he chose.

### D7. One context producer, authored at delivery

`chat-message` joins `CONTEXT_ITEM_RAIL` after `monitor`. The item is authored when the message
reaches a Run, because the relation line ("started this Run" or "arrived while it was live") and the
reply line depend on that Run. Its payload holds `kind`, `senderChatId`, `sourceRunId`, `relation`,
`title`, `body`, and the artifact locator when one exists. Those fields are the hook for
[#2479](https://github.com/usestead/stead/issues/2479).

The body rule copies the `<file>` precedent (`chats/instructions-item.ts:190`): the shared
reserved-name rule, then an escape of each tag-shaped `chat-message` token. The title uses the rule
of the shared Chat row (`chats/chat-row.ts:21`): control characters and line separators become
spaces, then the reserved-name rule. The title sits on its own labelled line. A title is partly
model-written, since Stead generates it from the first message, so it does not sit inside a host
sentence.

The reply line needs to know if the Run can write to the sender Chat. The item's author evaluates
the `write` group for the canonical locator under the Run's mode, with the shipped permission
evaluator, and stores nothing about the result except the line.

### D8. A long body spills into an artifact of the recipient Chat

The author uses the shipped artifact store in the delivery transaction, as settled jobs do
(`jobs/bash-registry/bash-job-store.ts:145`). The artifact row names the receiving Run and the
delivery id in place of a tool call id. Its name prefix is `message`. The inline part is the head of
the body up to the shipped cap of 16,000 UTF-16 units (`packages/runtime-safety`,
`RESULT_TRUNCATE_CHARS`).

An owner fork of the recipient does not copy this artifact, because `fork-artifacts.ts` reads only
tool parts. The fork keeps the inline head. A copy rule would modify `owner-chat-forks`, which
`tool-search` also modifies, and it is not needed for the feature to work.

### D9. Refusals use the shipped error types

| Case                                          | Type                    |
| --------------------------------------------- | ----------------------- |
| Malformed, root, message, or selector locator | `invalid_path`          |
| Missing, foreign, or deleted Chat             | `not_found`             |
| `replace: true`, or empty content             | `invalid_input`         |
| The Chat of the source Run                    | `unsupported_operation` |
| Archived recipient                            | `conflict`              |
| No owner-accepted mode, or no enabled mode    | `unavailable`           |
| Write chain at its limit                      | `rate_limited`          |

`not_found` reuses the text of the Chat reader, "The Chat resource was not found.", and the same
owner query, so the three cases cannot diverge. The order of checks is locator, owner, own Chat,
archive, mode, limit. `write` keeps `stopsRunOnUnknownOutcome`, and a Chat write is one datastore
transaction, so its outcome is always known.

### D10. The result is the delivery word

The structured result is `{ status, operation: 'write', path, delivery }`, and the model text is
`sent <locator> (<delivery>)`. The word reflects the state at the write. A `steered` message whose
Run ends before the next step boundary becomes pending, as an owner steer does.

### D11. Owner surfaces reuse the notice row

The web reader gains `chat-message` in `NoticeProducer`
(`apps/web/lib/services/chat/context-item-envelope.ts`) and one transcript part beside
`job-notice-part.tsx`. It reads the payload fields of D7, not the rendered text. The pending list
gains one row kind. A dropped relay or notice is a Run event, `chat_message.dropped`, with the kind
and the reason, and the transcript renders it as a notice at the end of that Run.

The answer to Leo named Session details for the dropped relay. That panel has sections for jobs,
changes, and repository state, and none for Run events. The transcript is where an interrupt and a
delivered message already show.

### D12. The limit follows the null convention

`runs.maxWritesPerChain` uses `nullableNumberOrToken`
(`instance-config/stead.config.schema.json`), as `runs.timeoutSeconds` and `tools.maxStepsPerRun`
do. It is the first such key with a numeric default. Zero fails startup, because "the system never
reads zero as unlimited".

## Threats

| Threat                                                    | Control                                                                                                   |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| T1. A Run writes into a Chat of another owner             | Owner from the trusted Run identity. Forced RLS. One `not_found` for missing, foreign, and deleted Chats. |
| T2. A low-mode Run steers a higher-mode Run               | The eligibility rule of D2. A message that is not eligible never reaches that Run.                        |
| T3. A message starts a Run with more authority            | The lower-of-two rule of D3. No ceiling means a refusal.                                                  |
| T4. A body forges host lines, the sender, or the envelope | Stead derives the sender and relation. The body has its own element, with two neutralization rules.       |
| T5. A title forges an instruction                         | The title rule of D7, on a labelled line, with a statement that it is not an instruction.                 |
| T6. Two Chats loop without end                            | The write chain count, charged atomically with each message. Relays and notices do not cause each other.  |
| T7. A delete resets the count                             | The count lives outside the Chat and stays while a Run or a pending item names it.                        |
| T8. A message reaches the public view                     | Host messages and context items are already outside the public projection. Two scenarios pin it.          |
| T9. Another Chat reads the artifact of a long body        | The artifact belongs to the recipient Chat. The shipped rule returns `not_found` elsewhere.               |
| T10. Injected text in one Chat directs another Chat       | Accepted, within the owner's authority, and bounded by D3. The threat model gains this passage.           |

T10 is the risk that the authority ticket accepted: an instruction injected into Chat A can make
Chat B read from its own Workspace and send the result back. The lower-of-two rule limits writes and
shell. It does not limit reads.

## Prior art

- **oh-my-pi**, at `de397d59d3`. `write agent://<id>` returns a delivery receipt (`injected`,
  `woken`, `revived`, `failed`). A peer message enters the recipient as an agent-attributed message.
  A woken turn's final output is relayed to the waker once. Its bus is in memory, its mailbox drops
  the oldest message past 100, and nothing bounds a ping-pong. Stead copies the receipt and the
  single relay, and none of those three.
- **Loop bounds, stop semantics, and framing** across harnesses are in
  `docs/research/product-vision/2026-12-23-agent-message-loop-bounds/`. Those pages are the evidence
  for the count unit, for Stop as an interrupt, and for the item's wording.
- **Peer agent classes** against the subagent contract are in
  `docs/research/product-vision/2026-12-19-peer-agents-as-child-runs/`.

No reference was run for this change. The oh-my-pi facts come from the issue brief.

## Risks / Trade-offs

- [A coordinator with several workers shares one count of 100] → The operator raises or disables
  the limit. The refusal names the limit, so the cause is visible.
- [A slow loop through monitors is outside the write chain] → The monitor wake allowance bounds it.
  Revisit if a monitor-driven exchange appears in use.
- [A sender waits with no signal while its Run is in a quota wait] → Deferred by Leo. The Run is
  live, and a relay or a failure notice follows when it ends.
- [Messages are invisible to `read` and `search`] → [#2479](https://github.com/usestead/stead/issues/2479).
- [A fork of the recipient loses the artifact of a long body] → The inline head stays. Documented on
  the `chat://` reference page.
- [`steered` can be stale when the Run ends before its next step boundary] → The message stays
  pending and follows the order rule. The sender's reminder already says that no reply is promised
  for a steered message.
- [The settlement path gains a queue job] → It is one enqueue in an existing transaction, and the
  worker is idempotent on the source Run and the kind.
- [Layer 2 and layer 3 are separate PRs] → They merge together, so no released state shows a Run
  that the transcript does not explain.

## Migration Plan

The schema change is additive: one table, one nullable column on `runs`, and one more value for a
text column that has no database enum. No backfill is needed, because a Run with no chain is on a
new chain.

An installation that allows the whole `write` tool admits Chat writes from the first deploy. The
operator page says how to refuse them with one reject clause. Rollback is a revert of the layers.
Pending `chat` items of a reverted installation are rows that no code reads, and they cascade with
their Chat.

## Open Questions

- The exact sentences of the five item variants. `context-injection` leaves wording to the producer,
  and `$prompt-review` checks it in the layer that adds the template.
- The name prefix of the artifact, `message`, against the locator grammar of `tool-artifacts`.
