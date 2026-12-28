## Context

See `proposal.md` for the motivation. This file holds the current state that shapes the approach,
the decisions, and the threats. Paths are relative to `apps/api/src` unless they name another root.

What ships before this change:

- **The Chat reader refuses every mutation.** `tools/chat-read.ts:18` returns
  `unsupported_operation` before it parses the locator. One reader per scheme serves `read`, `edit`,
  and `write` (`tools/locator-reader.ts:50`), and the Chat feature registers it in
  `chats/chats.feature.ts`.
- **Host-authored pending items exist.** `chat_deliveries` holds producers `owner`, `job`, and
  `monitor` (`db/schema/chat-deliveries.ts:68`). A `job` or `monitor` row has mode `notice`, a
  `sender_ref`, and `settings`.
- **Rules for a `notice` item are written for every notice.** A pending notice keeps a Run from
  completion (`run-steering`, "A pending item at the final answer continues the Run"). It keeps a
  Run from a wait (`durable-runs`, "A Run starts to wait only when nothing is pending"). A turn Run
  takes all pending notices (`background-jobs`, "A held notice goes with the next Run"). A notice at
  a boundary becomes a `job` context item (`run-steering`, "The items delivered at one boundary form
  one user message").
- **A host can start a Run.** `runs/job-notice-run.service.ts` stores a host message (a `user` row
  with no sender and no text part), creates the Run, marks the notices delivered, and enqueues the
  first queue job in one transaction (`startHostRun`, `createHostRun`).
- **The mode of a host-started Run is already derived.** A job-notice Run keeps the mode of the Run
  that started the job. A monitor Run takes the latest owner-chosen mode through `latestOwnerMode`
  (`runs/monitor-run.service.ts:393`) and maps `bypass` to `default`.
- **Run end has one common point.** `RunsRepository.markFinished` (`runs/runs-repository.ts:497`)
  returns undispatched job notices and pauses the queue in the settlement transaction. It returns
  only `job` rows. This change extends that return to `chat` rows
  (`chats/deliveries/undispatched-items.ts`). Only the main path then
  promotes the next owner queue item (`runs/queue-promotion.ts:74`), and that promotion has no
  notion of a paused queue: a queue is paused because nothing completes.
- **The rail is a closed registry.** `CONTEXT_ITEM_RAIL` (`chats/context-item.ts:65`) lists each
  producer with its order. An unregistered producer renders nothing. Forms are `notice`, `snapshot`,
  and `checkpoint`.
- **A context item cannot reveal the mode or a policy decision.** `permission-modes`, "The
  permission mode is not model-visible", lists the only sources from which the model learns of a
  policy decision. The tool declarations of a `read-only` Run and a `default` Run are identical.
- **An artifact is readable only in its own Chat** (`tool-artifacts`, "Artifacts belong to their
  Chat and its owner"). Its name is the name of the tool that made it, and Stead stores it only when
  the Run can read it.
- **`runs.origin` is `owner` or `agent`.** No start path sets `agent` today. The code only copies it.
- **The Chat row lock is `FOR UPDATE`** (`chats/chats-repository.ts:702`), and that row is locked
  from two directions already.
- **Runs cascade with their Chat** (`db/schema/chats.ts:393`). `runs.source_run_id` is the only
  Run-to-Run link, and it serves follow-up Runs.
- **A write is replayed only when no attempt record exists.** Recovery refuses a replay when a
  `native.attempt` event exists (`runs/execution/run-claim.ts:241`). `write` has
  `stopsRunOnUnknownOutcome`.

## Goals / Non-Goals

**Goals:**

- One mechanism that ordinary Chats use now and that subagents reuse.
- No path by which a message raises authority, crosses an owner, or loops without a bound. One exception is accepted: the wake Run of a monitor (OQ1).
- Reuse of the pending item table, the host message, the host-started Run, and the rail.

**Non-Goals:**

- A new context item form or a new tool.
- A bus, a mailbox service, or a process-local queue. The pending item is the mailbox.
- Lineage columns for parent and child Chats.

## Decisions

### D1. A Chat-to-Chat message is a pending item with producer kind `chat` and mode `chat`

The item has the sender Chat as `sender_ref`, no parts, and columns for the body, the kind
(`written`, `relay`, or `failure`), the title of the sender Chat at the write, the source Run, the
permission mode of that Run, and the write chain. The title is a copy, so the pending list and the
context item need no read of a sender Chat that the owner may have deleted. It is null for a Chat
without a title. A check constraint binds the producer `chat` to the mode `chat`. It requires the
sender, the kind, the source Run, the write chain, and no parts, and a body for a written message or a relay. It
refuses the message columns on an item of another producer. A fallback relay and a failure notice are the same row with another kind, so one delivery
path serves all three.

Those two kinds have three more columns:

- `answers_delivery_id`: the written message that the relay or the notice answers;
- `reply_seq`: the message sequence of the relayed reply, a positive number, for a relay only;
- `ended_run_status`: `failed` or `expired`, for a failure notice only.

One more column, `write_back`, says if a written message is a write back (D13). It is false on every other
item, and the check constraint refuses another value there.

The status is a copy, and the answered message has no foreign key, because the owner can delete the
sender Chat and its Runs while the item is pending. The check constraint requires each field for its
kind and refuses it for the others. A failure notice has no body. A unique index on the owner,
the answered message, and the kind is the key of D5. It counts an item in any state. The owner comes
first, so an item of one owner cannot block an item of another.

The body is not a part. `storeDeliveredMessage` (`runs/segment-delivery-close.ts:207`) copies the
parts of a delivered item into the user message, with the owner as sender when a steer shares the
boundary. A body in a column of its own cannot become owner text by that path.

The first draft gave the item mode `notice`. Review round 1 showed that the shipped notice rules
listed under Context apply to every notice, and each one is wrong for a message that a Run may not
be allowed to take. A mode of its own keeps those rules true as written. `run-steering` states that
its notice rules do not apply to a `chat` item, and `chat-messaging` states the whole behavior.

Why not a `queue` item: the shipped queue takes only owner items, stores each as a user message with
the owner as sender, and starts a Run with the item's own settings.

Alternative: a new table for messages between Chats. Rejected, because the owner's pending list,
withdrawal, the order column, and the fork rule would each need a second implementation.

### D2. Delivery is one rule: the oldest eligible prefix, with the effects of an owner steer

A Run takes pending `chat` items in order, and it stops at the first one whose source mode is lower
than the mode of the Run. That prefix rule gives the order requirement and the authority requirement together. An item is eligible when it is in that prefix and the Run is not a compaction Run.

Leo decided on 2026-12-24 that an eligible message acts on a live Run as an owner steer does, so
that owner messages and messages from another Chat share one logic. An eligible `chat` item
therefore takes part in every place where a pending steer does:

- the worker signal at admission, which makes an open call of a tool that yields return early
  (`run-steering`, "A steer and a notice signal the worker");
- `stepEndSignal` (`chats/chat-deliveries.repository.ts`), which ends the model's step loop so
  that a boundary can deliver;
- `hasPendingSteering` and the wait check, which keep a Run from a wait, and the waker
  that moves a Run out of `awaiting_jobs` (`durable-runs`, "One waker resumes a Run that waits");
- `lockPendingBoundary` at a step boundary, at the final answer, and at a model switch or a
  Continue on next candidate, both with the cause `failover`;
- the start of a Run by a user message of the owner: a send, a promoted queue item, or a paused item
  that the owner releases. A follow-up Run adds no user message, so it takes the items at its first
  step boundary.

A withdrawal can make a later item eligible, so the withdrawal of a `chat` item runs the same signal and wake as an admission. It locks the Chat row before the item, as a boundary does, so no Run starts to wait beside a message that became eligible. It starts no Run. Each read in the list applies the eligibility filter. An item that is not eligible is in none of
them: it cannot hold a higher-mode Run open, and it starts a Run of its own after that Run
completes. No message wakes a quota wait, and no owner steer does either (`quota-wait`, "Only the
deadline job, a cancellation, and Continue on next candidate wake a quota wait").

The mode of a live Run is the stored `runs.permission_mode`. A worker can run a `bypass` Run as
`default`, but admission and withdrawal see only the row. The stored mode is never the lower of the
two, so the rule can only refuse more.

An eligible message also wakes a stuck Run in `awaiting_jobs`, whose deadline job is gone. Its status
becomes `queued`, and it can execute again. The message ends no Run by that wake.

A Run starts for the oldest pending `chat` item in three places:

- at the write, relay, or failure notice, when the recipient Chat has no live Run;
- in the settlement transaction of a `completed` Run that starts no owner queue item;
- after a compaction Run completes, where job notices are rechecked today.

The second and the third place start the Run in a savepoint of the settlement transaction. A failure
there leaves the message pending and the completed Run with its reply, and Stead logs only the kind
of the failure. A deadlock, a serialization failure, or a queue id collision runs the whole
settlement again. A completed Run with a recorded cancellation starts no message, as it promotes no
queue item.

After a Run that does not complete, nothing starts. The first place releases the backlog when a
later message arrives, which is the answer to the order question.

**The queue pause becomes a stored state.** Today a queue is paused only because nothing completes:
promotion (`runs/queue-promotion.ts:74`) takes the first owner queue item whenever a Run completes.
A message-started Run that completes in a stopped Chat would therefore start the owner's paused
items. Leo decided on 2026-12-24 that the message still starts its Run and that the owner's items
stay paused. `chats.queue_paused_at` is set whenever a Run ends while owner items are pending and none of them starts a Run: where `pauseBehind` runs today, where a promotion finds an item that it cannot start, and where a promotion returns early for an archived Chat. It is cleared by each act of the owner that `run-steering`
lists: a send, a follow-up Run, `/compact`, and a mode change to steer or interrupt. Promotion reads
it, the deliveries API reports it, and the web labels the queue from it. The web derives the label
today from "no live Run and a pending owner item", which is false while a message-started Run is
live.

A job notice that can start a Run by its own rule does so first, with the settings of the notice, and a pending message then meets a live Run. A message-started Run takes only the notices that could not start a Run, such as one held after a Stop, and its mode is that of D3. No Chat-to-Chat message is eligible for a compaction Run, which has no step boundary (`run-steering`, "Owner items during a compaction Run are queue items").

One Run starts per item, not one Run for all pending items as job notices do. A Run that several
senders started would have several write chains and several relay recipients. The other pending
items still reach that Run at its first step boundary when they are eligible.

`markFinished` returns to `pending` each `chat` item that a Run took and did not dispatch, except
the item that started the Run. A failed Run that a written message started earns a failure notice in place of a
return. The context item is authored at dispatch (D7), so a returned item leaves no stored copy. No
column records which item started a Run. The item started its Run when that Run has the origin `agent`
and no `run.delivered` event of that Run names the item. The same rule gives the relation of D7.

Continue on next candidate moves a turn to a new host message, for a Run in a quota wait and for a
failed Run. It can do so before the first dispatch. Items of the old message then move to the new one,
because D7 reads the items by their message. They move only while the old message holds no stored
`chat-message` item. Each item keeps the Run that took it, which gives its relation.

A message-started Run can end before its first dispatch, at pickup or by a Stop while it is queued.
Its host message then has no item. A Regenerate of that turn authors the item at its own first
dispatch, from the delivered row that names the host message. The job-notice path skips a row whose
Run is not the current one (`runs/job-notices/job-notice-context.ts:32`), so this lookup is by the
message and not by the Run. A plain Continue cannot reach this case, because `turn-actions` refuses a
Continue of a turn with no reply. Continue on next candidate can, and it moves the item.

### D3. The mode is the lower of two owner-accepted modes

`latestOwnerMode` moves out of the monitor service and loses its `bypass` mapping for this caller.
The start of the Run compares it with the mode of the source Run, in the order `read-only`, `default`,
`bypass`, and then steps down to the highest enabled mode. An owner `/compact` also sets the
owner-accepted mode, as the shipped lookup does for a monitor. The mode of a pending message is
computed when its Run starts, from the stored mode of the source Run and the owner-accepted mode at
that time.

`permission-modes` says that a mode comes only from the request of the authenticated sender. Job
notices and monitors already derive a mode, each in its own capability. This change does the same.
Both inputs are modes that the owner accepted, and no tool argument selects a mode, so the scenario
"A model argument cannot select a mode" still holds.

A Chat with no owner-started Run has no ceiling, so the write is refused. A monitor leaves its
notice pending in the same case (`resource-monitoring`, "Automatic Runs use the last Owner-selected
mode").

A pending item whose mode or model settings stop being valid stays pending and blocks the items
behind it, as a queue item does today (`run-steering`, "A queue item that a send cannot use stays
pending"). The owner sees it in the pending list and can withdraw it.

### D4. The Run starts through the host-Run path

The Chat writer calls the shipped `createHostRun` path with the recipient Chat's stored model
selection, the mode of D3, and origin `agent`. The host message carries one `chat-message` context
item. The transaction locks the recipient Chat row, as job settlement does, so single-flight and the
archive check use the same lock.

A Chat write is a native effect, so it starts with the shipped admission check (`durable-runs`,
"Native effect admission"). `NativeFilesRepository` locks the source `runs` row, checks the owner,
the expected attempt, the status, and the cancellation request, and only then records
`native.attempt` (`runs/native-files-repository.ts:175`). A superseded worker and a stopped Run
therefore send nothing. That check records the attempt first, because it does both under one lock. A
later refusal of D9 rolls back the transaction, so a refused write leaves no attempt for recovery to
find. The transaction also records the `native.result` of an accepted write. A recovery then gives
the open call its real result.

The lock order is the source `runs` row, then the recipient Chat row, then the write chain row. That
is the Run-then-Chat order of a shipped delivery (`SPEC.md`, "In-Run steering"), with another Chat
in the second place. Two writes in opposite directions each hold their own `runs` row and want the
other's Chat row, which is not a cycle. A cycle needs four parties: two such writes and an owner send
in each Chat, because a send takes the Chat row first. The transaction runs under the shipped
`retryRunTransaction`, which runs a deadlock victim again.

The wake of a recipient Run in `awaiting_jobs` also locks the `runs` row of that Run, after its Chat
row. An owner steer and Continue on next candidate use the same order. No worker holds that Run.

### D5. Relays and failure notices leave through a queue job

The settlement transaction holds the lock of the Chat whose Run ended. A relay must insert a row for
another Chat, and that insert takes a key-share lock on the other Chat row, which waits for a
`FOR UPDATE` holder. Two Chats that end at the same time and relay to each other would deadlock.

Settlement therefore enqueues one job inside its transaction (`job-queue`, "A producer may enqueue a
job inside its own transaction"). The job names the ended Run. Its worker runs the delivery code of a
written message, with one Chat lock. The job id is the Run id, so one ended Run has one job. Its
payload holds the Run id and the owner id, and never the text of a reply. Both come from the row of
the ended Run.

One method, `RunDispatchService.enqueueMessageReply`, decides whether an ended Run gets a job. It
gives none to a `cancelled` Run and none to a Run that answers no written message. A Run that an owner
send starts costs no query. A follow-up Run reads its source Runs, and a job-notice Run with the
origin `agent` costs one lookup, in the transaction of the end. Each path that can end a turn Run with
a status other than `cancelled` calls that method after the terminal event:

- the settlement of a worker (`RunSettlement`), which also covers the dead letter of a Run;
- the claim of a worker that finds the Run expired or stopped (`AttemptSettlement.settleAtClaim`);
- the expiry of a stuck Run by an act of the owner (`claimActiveRunSlot`);
- the failure of a Run that the queue refused (`RunDispatchService.dispatch`).

In the first two paths a refused job rolls back the end of the Run. The last two paths use a
savepoint, because the end of that Run must free its Chat although the queue refuses jobs
(`durable-runs`). Stead then logs the kind of the failure, and the sender Chat gets nothing. No Run
event records it. Only a follow-up Run of the turn can come to the last path, since a message-started
Run enters the queue in the transaction that creates it. A Run with a cancellation
request can have a job when it does not end `cancelled`. The worker owns the rule on a Stop, and it
sends nothing for that Run.

The worker locks the recipient Chat, then the rows that the admission locks there, then the write
chain. It locks neither the ended Run nor its Chat. Only the insert of a drop event takes the foreign-key lock on that Run.
It skips the admission check of D4 and records no native attempt: its source Run is terminal by
definition, and the unique key below prevents a repeat.

The guards read recorded facts about the written message that started the turn:

- a write back gets no relay (D13);
- a unique key on that message and the kind allows one relay and one failure notice, across retries
  of the job and across follow-up Runs of the turn;
- "wrote to the sender" counts every accepted `chat` item of kind `written` from a Run of that turn
  to that Chat, in any state. A withdrawn message still counts, so a withdrawal cannot cause a
  relay.

The worker reads both guards after it locks the recipient Chat, so of two Runs of one turn only the
first one sends. Every answer to one written message goes to one Chat, so that lock covers the read
and the insert of each answer. The unique key stays as the invariant of the datastore. The delete of
the recipient Chat removes the items that show a write back. The worker then looks for the
`native.result` event of an accepted write to that Chat on the Runs of the turn. With such an event
no relay was owed, and it records no drop. It sends in a savepoint. A refusal rolls back the item, the Run that it started,
and the charge. The outer transaction then records the drop on the ended Run. An archived Chat, a
Chat that does not exist, and the write chain limit have a reason each. A Chat without an available
mode and a Chat whose stored settings are not valid share the reason `unavailable`. A Run that has a
drop event sends nothing more, so a redelivered job records one event. A relay or a notice can go out
before the owner deletes the recipient Chat, and a follow-up Run can then end. That Run records a
drop. This is a known limit: the deletion removed the record of the earlier relay or notice, so the
worker cannot know that none was owed.

The final reply is the reply to the last message that reached the Run. A last segment can store no
reply, for example after a batch of a monitor that needs no answer. The relay then holds the newest
reply that this Run wrote. A stored reply without text gives no relay. A reply that a follow-up Run
took over gives none either. The end of that Run sends its own relay or failure notice, unless the
owner stops it. The recipient Chat then gets nothing. The worker reads the reply after it locks the
recipient Chat, because a follow-up Run can take the reply over while the job waits for that lock.

A Run with a cancellation request sends neither a relay nor a failure notice, whatever its terminal
status. The final answer, a failure, or an expiry can win the race against the Stop, and each kind
starts work in another Chat. A `completed` Run of this kind also starts no queue item and no pending
message (D2).

For a follow-up Run, the turn of a written message lasts until the next user message of the owner in
the recipient Chat.
The worker follows `runs.source_run_id` from the ended Run back to the first Run, and finds the
written message that started it. It then looks for a message of the owner between the messages on
which the two Runs started, as `run.created` records them. The host message alone cannot tell the
turn, because Continue on next candidate, a model switch, and a job notice each move the Run to a
new one. The follow-up Run inherits the rules of the turn. It is an `owner` Run on a new write chain,
and its relay is charged to that chain. An owner steer ends the turn for the follow-up Runs after
it, and not for the Run that it reached: that Run still sends its relay.

A fallback relay names the `chat://` message locator of the final reply. The recipient of the relay
is the same owner and can read that message, so a long reply needs no artifact.

### D6. The write chain is a table of its own

Every Run has a chain id from its creation, in `runs.write_chain_id`. The column is not null and
defaults to a new identifier, so the existing Runs and every start path that says nothing get a
chain of their own. `write_chains` holds `id`, `owner_user_id`, `count`, and `created_at`, under
forced RLS with an owner policy. A chain row exists from the first charge. A Run whose id has no row
is on a chain with the count zero.

Membership is a copy of the id at the start of a Run:

- a message-started Run copies it from its item, which copied it from the source Run at the write;
- a job-notice Run copies it from the Run that started the job of its first pending notice, where
  it also takes its settings. It reads the id when the notice starts its Run. Two jobs of one Run
  give two Runs on one chain, also when the first Run sent nothing;
- an owner steer or interrupt gives the Run a new id when it reaches the Run, and so does a
  `/compact` that reaches a live Run. Continue on next candidate that moves a Run out of a quota
  wait starts no Run, so it keeps the id;
- every other start path takes the default, monitors included.

The settled rules name writes, relays, and job notices as joins, and they do not name monitors. A
monitor has its own wake allowance (`runs/job-notices/monitor-wake-allowance.ts`).

The charge is one statement. It inserts the row with the count 1, and on a conflict it adds one
where the count is below the limit. No returned row means the limit. With the limit disabled, the
predicate is dropped. A write changes no `runs` row. It holds the lock of D4 on its own Run only.

Runs cascade with their Chat, so the count cannot live on a Run. The delete of a Chat removes each
chain row whose id no remaining Run and no remaining item holds. That removal is a statement of its
own, after the delete of the Chat in the same transaction, so that it reads the rows that a
concurrent write committed. A Run
that can still charge a chain holds its id, so that removal cannot race a charge.

Alternative: a chain row for every Run, with a foreign key. Rejected, because nearly every Run sends
no message, and the table would hold one unused row for each.

Alternative: a counter per Run pair, or a hop depth on the message. Rejected by the loop-bound
decision: Leo's Chats hold long discussions, and a per-chain count of writes is the unit he chose.

### D7. One context producer, authored at dispatch

`chat-message` joins `CONTEXT_ITEM_RAIL` after `monitor`. The item is rendered from the delivered
rows in the preparation transaction, as job notices are (`runs/job-notices/job-notice-context.ts`),
and stored only in the transaction that dispatches the model request. The relation line and the line about a write back depend
on that Run, and an item that a Run took and never dispatched then leaves no copy in the history. Its payload
holds `kind`, `senderChatId`, `sourceRunId`, `relation`, `title`, `body`, and the locator of the
artifact (`artifactLocator`) or of the relayed reply (`replyLocator`). When a body was cut and no artifact holds the rest, the payload
also holds `omittedCharacters`. The model text of a written message states that count. The model text
of a relay names the reply in its place, and the count tells the web client of the cut. The payload
of a failure notice holds `endedRunStatus` and no body. Those fields are the hook for
[#2479](https://github.com/usestead/stead/issues/2479).

The body rule is the shared reserved-name rule (`neutralizeReservedDelimiters`), then an escape of
each `chat-message` tag token. The title uses the rule of the shared Chat row (`chatTitleLabel` in
`chats/chat-row.ts`), then the same tag escape, so a title cannot open a second element. A title is partly model-written, since Stead
generates it from the opening message of the Chat, so it sits on its own labelled line and not inside a host
sentence.

The write-back line of a written message also says what occurs without a write. For a first message
that started the Run, the final reply goes to the sender Chat one time. For a write back
that started the Run (D13), the sender Chat gets no reply. For a message that joined a Run, Stead sends
nothing back.

One template serves the three kinds. A relay and a failure notice say that they are information.
Both say that no message back is necessary, and neither names the way to write back. A relay keeps the rank
sentence of a written message. A failure notice has a rank sentence for the title only.

**The write-back line depends only on the tool catalog.** The loop-bound ticket says that the host
omits the line "when the recipient may not write to the sender". An item that changes with the mode
or with a permission group would tell the model its mode or a policy decision, which
`permission-modes` forbids. The line is therefore present whenever `write` is offered. A `read-only`
Run that tries the write gets `permission_denied`, a source that the shipped rule allows, and the
fallback relay still carries its final reply if a first message started it.

### D8. A long written message spills into an artifact of the recipient Chat

The author uses the shipped artifact store, as settled jobs do
(`jobs/bash-registry/bash-job-store.ts:145`). The preparation transaction of D7 reserves the artifact
number, because the rendered item names it. The dispatch transaction inserts the artifact. A reserved
number can stay unused: a compaction can cause a second preparation, or an attempt can end before its
dispatch. The tool name is `write`, the tool that made the
content, so the locator is `artifact://write-<n>` and `tool-artifacts` needs no change. The row names
the receiving Run and the delivery id in place of a tool call id.

Stead stores the artifact only when the receiving Run can `read` its locator. This condition is
narrower than the shipped one, which also counts the host files of `bash`: the item names only an
`artifact://` locator, and host `bash` cannot open it. The inline part is the head of the body up to the shipped cap of 16,000 UTF-16 units
(`packages/runtime-safety`, `RESULT_TRUNCATE_CHARS`). The stored `body` field of the item holds that
head, and the artifact holds the full body. A body over `tools.artifacts.maxBytes` gets no artifact.
The item then states the count of the characters it leaves out, and the recipient cannot read them.

An owner fork of the recipient does not copy this artifact, because `fork-artifacts.ts` reads only
tool parts. The fork keeps the inline head. A copy rule would modify `owner-chat-forks`, which
`tool-search` also modifies.

### D9. Refusals use the shipped error types, and a write is never repeated

| Case                                            | Type                    |
| ----------------------------------------------- | ----------------------- |
| Malformed, root, message, or selector locator   | `invalid_path`          |
| Missing, foreign, or deleted Chat               | `not_found`             |
| `replace: true`, or empty content               | `invalid_input`         |
| The Chat of the source Run                      | `unsupported_operation` |
| A superseded attempt, or a stopped or ended Run | `executor_unavailable`  |
| Archived recipient                              | `conflict`              |
| No owner-accepted mode, or no settings to start | `unavailable`           |
| Write chain at its limit                        | `rate_limited`          |
| A failure that rolled the write back            | `execution_failed`      |

`not_found` reuses the text of the Chat reader, "The Chat resource was not found.", and the same
owner query, so the three cases cannot diverge. The order of checks is the locator, `replace`, empty
content, the admission check of D4, the own Chat, the owner, the archive state, the owner-accepted
mode, the settings to start, and the limit. The Chat of a Run always belongs to the owner of the Run,
so the check of the own Chat before the owner lookup reveals nothing. The admission check returns the
shipped `executor_unavailable`.

A Chat without settings to start gets the refusal only when the message must start a Run. A message
behind an older one that cannot start is accepted, and its delivery is `queued`.

A failure before the commit sent nothing, so `write` returns `execution_failed` and says so, and the
source Run continues. The log holds only the kind of the failure, because its text can hold the body.
Only a failed commit can have sent the message. It stays an unknown outcome, which stops the source
Run as for each native mutation. That stop uses the native-mutation abort of the Run, which exists only
with a `machines` section. Each process that offers `write` has one, because Stead offers `write` only
with a configured default Machine (`instance-config/loader/offered-tools.ts`).

The transaction of a Chat write records a `native.attempt` event for the source Run. A retry of a
segment starts the model again, and the new call has a new tool call id, so a key on the call cannot
stop a second message. The shipped rule can: a redelivered attempt that finds a native mutation in
its segment settles the Run `outcome_unknown` without a model request
(`runs/execution/run-claim.ts:239`). The message that the first attempt sent stays delivered, and
the Run that sent it fails. A message-started Run that fails this way sends a failure notice.

### D10. The result is the delivery word

The structured result is `{ status, operation: 'write', path, delivery }`, and the model text is
`sent <locator> (<delivery>)`. The word reflects the state at the write, after the start of a Run. A
message behind an older one that started a Run is therefore `steered` when that Run can take it. A live Run with a cancellation request takes nothing
more, so a message to it is `queued`. A `steered` message whose Run ends before it takes the message stays pending and follows D2.

### D11. Owner surfaces reuse the notice row

The web reader gains `chat-message` in `NoticeProducer`
(`apps/web/lib/services/chat/context-item-envelope.ts`) and one transcript part beside
`job-notice-part.tsx`. It reads the payload fields of D7, not the rendered text. The pending list
gains one row kind. Its row of a failure notice says that the Run did not complete, because the
deliveries API reports the kind and not the status. The transcript notice names the status. Both show the stored title of the sender Chat as plain text, without the model
escapes of D7. The current state of that Chat decides only whether the title is a link.
Stead stores the item at dispatch, so an open Chat reads its history again when the Run reports
progress and its host message has no parts yet. That read covers only a host message without parts.
A message that shares a message of the owner, or a host message that already holds an item, shows its
notice at the next read of the history, which can be the end of the Run. The pending list cannot
start that read: an item leaves it before the dispatch stores the notice, and also when the owner
withdraws it. A dropped relay or notice is a Run event, `chat_message.dropped`, with the kind, the
reason, and the id and the title of the recipient Chat. It is the one event that can follow the
terminal event of its Run, so the live stream has already ended. The history response of the Chat
carries it in a field of its own, and the transcript renders it as a notice at the end of that Run.
Nothing pushes it: an owner who watches the Chat sees the notice at the next read of the history.
The field is `droppedMessages`. It holds what the Runs of the requested window dropped, and it is
read under the owner in the snapshot of that window. A Run belongs to the window that holds its
message or the reply to it. When that message has no reply, a window that holds a reply of the Run
also counts. Two pages that split a turn thus report the same one, and the client
shows one notice for each Run and kind. The notice names the recorded title of the recipient Chat,
with no link when the reason is a Chat that does not exist. The field leaves out a dropped relay when
the reply row belongs to a later Run, and it keeps a dropped failure notice.

The answer to Leo named Session details for the dropped relay. That panel has sections for jobs,
changes, and repository state, and none for Run events. The transcript is where an interrupt and a
delivered message already show.

### D12. The limit follows the null convention

`runs.maxWritesPerChain` uses `nullableNumberOrToken`
(`instance-config/stead.config.schema.json`), as `runs.timeoutSeconds` and `tools.maxStepsPerRun`
do. It is the first such key with a numeric default. Zero fails startup, because "the system never
reads zero as unlimited". The refusal compares with "not lower than", so a lowered limit applies to
a chain that is already over it.

### D13. A write back earns no relay

Decision Q38 = B, Leo, 2026-12-27. In a run with a live model, Chat A wrote to Chat B, and B answered
with `write`. That message started a Run in A, which told the owner the answer and wrote nothing.
Stead relayed that text, meant for the owner, to B, where it started a third Run. The item said that
no acknowledgment is necessary, and Stead sent one.

A written message is a write back only when a first message from its recipient Chat started the turn
of its source Run, and the owner sent nothing to the Chat of that Run after it. Each other written
message is a first message.

A Run that a write back started sends no fallback relay. It still sends a failure notice. The first
version of this layer dropped the notice too, and its definition took each written message from the
recipient Chat that reached the source Run. Review reversed both, because a request can be recorded as
a write back. A model can make up for a relay that does not come: its reminder tells it to write. A
failed Run cannot write, so without the notice its end leaves no trace.

The writer reads the turn (D5) under the lock of the source Run, and stores the result in
`chat_deliveries.write_back`. The reply worker and the context item read the column. Nothing derives
it later, because the owner can delete the Chat that wrote back before the Run ends.
`answers_delivery_id` cannot hold it: the check constraint refuses that column on a written message,
and its unique index allows one answer of a kind, while a Run can write back two times.

The end of a completed Run that a write back started still enqueues its job, and the worker sends
nothing.

Known limits:

- A request that a Run sends to the Chat whose first message started its turn is a write back, also
  when it is a question or a new task. The Chat that sent the request gets no relay. Mitigation: the
  recipient is told that the sender Chat gets no reply without a write, and a failure sends a notice.
- An answer that a Run writes after an owner steer is a first message. So is an answer to a message
  that joined its Run, and an answer from a job-notice Run. The Chat that gets the answer can then
  relay a final reply that the Chat that wrote it does not need. The same mitigation does not apply,
  but it is one message: a Run that a relay started sends no relay.
- A write back can start a `read-only` Run, when the owner last used the Chat in that mode. That Run
  cannot call `write`. If it completes, a question in the write back gets no answer and no notice.
  If the model tries the call, the owner sees the refusal in that Chat.

Prior art, in
`docs/research/product-vision/2026-11-07-agent-execution-substrate/agent-communication.md`: OpenClaw
delivers a reply once and tells the model that its response does not go back to the child session. In
oh-my-pi, a relayed answer never wakes its source, so two idle peers do not answer each other forever.

## Threats

| Threat                                                    | Control                                                                                                                                                                |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1. A Run writes into a Chat of another owner             | Owner from the trusted Run identity. Forced RLS. One `not_found` for missing, foreign, and deleted Chats.                                                              |
| T2. A low-mode Run steers a higher-mode Run               | The eligibility rule of D2. A message that is not eligible never reaches that Run.                                                                                     |
| T3. A message starts a Run with more authority            | The lower-of-two rule of D3. No ceiling means a refusal. A monitor is an accepted gap (see below).                                                                     |
| T4. A body forges host lines, the sender, or the envelope | Stead derives the sender and relation. The body has its own element, with two neutralization rules.                                                                    |
| T5. A title forges an instruction                         | The title rule of D7, on a labelled line, with a statement that it is not an instruction.                                                                              |
| T6. Two Chats loop without end                            | The write chain count, charged atomically with each message. A Run that a relay or a notice started sends neither, and a Run that a write back started sends no relay. |
| T7. A delete resets the count                             | The count lives outside the Chat and stays while a Run or a pending item names it.                                                                                     |
| T8. A message reaches the public view                     | Host messages and context items are already outside the public projection. Two scenarios pin it.                                                                       |
| T9. Another Chat reads the artifact of a long body        | The artifact belongs to the recipient Chat. The shipped rule returns `not_found` elsewhere.                                                                            |
| T10. Injected text in one Chat directs another Chat       | Accepted, within the owner's authority. D3 bounds it, except through a monitor (T3).                                                                                   |
| T11. Another Chat releases work that the owner paused     | The stored queue pause: a completed Run starts no owner item while the queue is paused (D2).                                                                           |
| T12. A context item reveals the mode or a policy decision | The write-back line depends only on the tool catalog (D7).                                                                                                             |
| T13. A crash sends a message twice                        | The native attempt of the write (D9), and the unique key on the written message and the kind (D5).                                                                     |
| T14. A Chat with a Workspace pin acts through another     | Accepted. The pin restricts the tools of its own Chat and does not follow a message.                                                                                   |

T10 is the risk that the authority ticket accepted: an instruction injected into Chat A can make
Chat B read from its own Workspace and send the result back. The lower-of-two rule limits writes and
shell. It does not limit reads.

T3 has a gap, which Leo accepted on 2026-12-25 (OQ1). A message-started Run can arm a monitor, and a
`read-only` Run can too. The wake Run of that monitor has origin `owner` and the owner-accepted mode
of its Chat, with `bypass` mapped to `default`. The body of the message is in the history of that Run.
The lower-of-two rule does not bound it. A `read-only` Run cannot call `write`, so its fallback relay is
the message that reaches the gap: the relay starts a `read-only` Run in the sender Chat, and a monitor
of that Run can lead to a `default` Run. A monitor that a Run of the owner armed earlier in the sender
Chat leads to the same Run without that step, because the wake reads only the owner-accepted mode and
the relay is in the history. Leo confirmed the acceptance on 2026-12-26 with both routes traced in
code. [#2496](https://github.com/usestead/stead/issues/2496) tracks the bound and asks if it belongs
on the monitor or on the wake.

T14 follows from the scope of a pin. Leo decided on 2026-12-25 that a Chat with a pin can send. The
intended use of the feature does not need a pin: each Chat has its own Workspace, and an owner works
from one Chat and sends work to specialized Chats in several repositories.

No operator setting turns the feature off for a `bypass` Run. A reject clause for `^chat://` in the
`write` group refuses a Chat write in a `default` Run, and `bypass` skips permission groups for every
tool.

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

- [Each eligible message moves the recipient's open foreground command to the background, as an
  owner steer does] → Leo chose one logic for owner and peer messages. A message that is not
  eligible has no such effect, and the write chain bounds how often it can occur.
- [A message that joins a message-started Run at its final answer changes what the fallback relay carries: the last reply answers the later message] → An owner steer has the same effect today. The first sender can read the earlier reply through the `chat://` locator that the relay names.
- [A message that joins a Run gives that Run a new step budget, as an owner steer does] → The write
  chain and the execution ceiling of the Run are the bounds.
- [Two Chats that steer each other keep both Runs live] → Each steer is one charge on the write
  chain, and the execution ceiling of each Run still applies.
- [A coordinator with several workers shares one count of 100] → The operator raises or disables
  the limit. The refusal names the limit, so the cause is visible.
- [A slow loop through monitors is outside the write chain] → The monitor wake allowance bounds it.
  Revisit if a monitor-driven exchange appears in use.
- [One message from a low-mode writer holds later messages behind it while a higher-mode Run is
  live] → It follows from the order decision. All of them start when that Run completes.
- [A message waits days behind a Run in a quota wait] → No owner steer wakes a quota wait either.
  Leo deferred a notice to the sender for this case.
- [A pending item that can no longer start blocks the items behind it] → An operator change of
  the enabled modes causes it. The owner sees the item in the pending list and can withdraw it. That
  frees the later messages for a live Run, but it starts no Run. On a Chat with no live Run they wait
  for the next write, completed Run, or Run that the owner starts.
- [A message whose start failed at the end of a Run stays pending with no live Run] → The next Run
  that completes or the next Chat-to-Chat message starts it, and the owner sees it in the pending
  list. The completed reply outranks an immediate retry.
- [A monitor wakes a Run above the mode of a message in its history, whether a message-started Run or
  a Run of the owner armed it] → Accepted and in the threat model (OQ1).
  [#2496](https://github.com/usestead/stead/issues/2496) tracks the fix.
- [A Chat write that ended before its transaction gets the shipped text of an interrupted `write`,
  which names a file to inspect] → Stead sent nothing, so a repeat is correct.
- [A stuck Run in the recipient holds its messages] → The owner's next send expires it, as today.
- [Messages are invisible to `read` and `search`] → [#2479](https://github.com/usestead/stead/issues/2479).
- [A fallback relay names the reply's `chat://` locator, and a Regenerate of that reply makes it unreadable]
  → The relay keeps its inline part, up to the tool-result cap. An artifact for a relay would need a
  name that is not a tool, which `tool-artifacts` does not allow today.
- [A final reply with one line over the result bound cannot be read through its locator] → `conversation-reads`
  returns `representation_too_large` for a first source line that does not fit. The relay then holds
  only the start of that reply. A relay stores no artifact, so the rest stays in the transcript of the
  recipient Chat for the owner.
- [A fork of the recipient loses the artifact of a long body] → The inline head stays. Documented on
  the `chat://` reference page.
- [The settlement path gains a queue job] → It is one enqueue in an existing transaction, and the
  worker is idempotent.
- [The delivery of a message and its owner surfaces are separate PRs] → `send`, which connects the
  tool, is above the layers of the owner surfaces and the replies. No message can exist before the transcript can show it.

## Migration Plan

The schema change is additive: one table, one column on `runs` with a default, nullable columns on
`chat_deliveries` for the body, the kind, the title, the source Run, the write chain, the answered
message, the relayed reply, and the status of the ended Run, one column `write_back` that is false by default, a check constraint and a unique index on those columns, and one more value for two text columns that have no database enum. The column default gives each existing Run a chain of its own. One statement in the migration sets the queue pause for each Chat that has a pending owner item and no live Run, because such a queue is paused today without a stored state. The migration `chat_message_write_back` of layer 2h adds `write_back` and replaces the check constraint. It has no manual statement: the default makes a stored message a first message.

An installation that allows the whole `write` tool admits Chat writes from the first deploy. The
operator page says how a reject clause refuses them in a `default` Run, and that `bypass` skips it.
Rollback is a revert of the layers. Pending `chat` items of a reverted installation are rows that no
code reads, and they cascade with their Chat.

### Revision boundary

The release of layer 2f, above layers 3 and 4, is one API and worker revision boundary (`REVIEW.md`, "Durable history and
Runs"). An older worker does not read a `chat` item, does not author the `chat-message` item, and
does not read the stored pause in promotion. In a mixed set of workers, an old worker could
complete a message-started Run and start an owner item that the pause must hold.

- **Rollout.** Stop new Run admission and keep the old API and workers until each live Run settles.
  Switch the API and every worker together. Run the pause statement of the layer 1 migration again, because an old worker ends a Run without the stored pause. Resume admission.
- **Rollback.** Stop new Run admission and let each live Run settle. Pending `chat` items stay as
  rows that the old revision does not read, so the owner withdraws them first or leaves them. Switch
  the API and every worker back together.

The operator page for scaling gets this procedure beside the Project context boundary. Layer 1
needs no boundary of its own: its stored pause only narrows what promotion starts, and an old worker behaves as `master` does today. A Chat that an old worker pauses after the migration has no stored pause, which the second run of the statement repairs before any message can start a Run.

## Open Questions

- OQ1. Settled on 2026-12-25. What bounds the wake Run of a monitor that a message-started Run arms
  (T3)? Nothing in this change. Leo accepted the gap, and the threat model and the operator page name
  it. The other option was to offer no monitor to a Run with origin `agent`. A stored mode ceiling for
  the wake Runs of a monitor is [#2496](https://github.com/usestead/stead/issues/2496). Confirmed on
  2026-12-26 with a second route in the picture: a monitor that a Run of the owner armed earlier wakes
  the same Run, and neither option covers it.
- The exact sentences of the item variants. Settled. `context-injection` leaves the wording to the
  producer, and the sentences are in `apps/api/src/chats/prompts/chat-message.md`, which layers 2a,
  4a, and 4d wrote and pinned with exact-output tests.
