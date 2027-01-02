# Design

## Context

See [proposal.md](proposal.md) for the motivation. Paths are relative to `apps/api/src`.

What ships and shapes the approach:

- `ChatMessageWriter` (`runs/chat-messages/chat-message-writer.service.ts`) sends a written message
  in one transaction: the admission of the native effect, the message, the Run it starts, the charge
  to the write chain, and the result. A refusal rolls all of it back.
- `MessageRunService.admit` starts a Run in an idle recipient Chat with that Chat's stored model
  selection, under the lower of the source Run's mode and the recipient's owner-accepted mode.
- The end of a message-started turn sends one fallback relay or failure notice to the sender Chat
  through a queue job, unless a Run of the turn wrote there itself.
- `latestOwnerMode` returns nothing for a Chat that no owner send started, and the write is refused.
- Recovery never repeats a call with a recorded native attempt.
- The write chain counts every message that one owner action led to, 100 by default.
- An owner send, a follow-up, a fork, archive, and deletion work on any Chat of the owner.

### Prior art

- **OMP** (`task`, at the revision in
  [the yield study](../../../docs/research/product-vision/2026-11-07-agent-execution-substrate/oh-my-pi-yield-and-messaging.md)):
  a background spawn returns at once, and the result arrives later. With `structured: false` the
  child's final message is the result. Depth is 2, and 32 children can run.
- **Claude Code** caps 20 subagents and depth 3; **Codex** caps 6 and depth 1
  ([#1764](https://github.com/usestead/stead/issues/1764)).
- **OpenClaw** spawns sessions with stored spawn edges, and its `/stop` follows them.

## Goals / Non-Goals

**Goals:** delegate a bounded task and get its result with one tool; add no second session, result, or
delivery mechanism; never raise authority.

**Non-Goals:** the items that the proposal lists, and any change to how a message-started Run works.

## Decisions

### D1. A subagent is a Chat with a spawn record

Four nullable columns on `chats` hold it: `spawned_by_chat_id`, `spawned_by_run_id`,
`spawned_by_tool_call_id`, and `spawn_permission_mode`. A check constraint keeps the last three
together and requires them beside the first. The record names the Run
and the call and not only the Chat, because a Chat has many Runs
([map L1](https://github.com/usestead/stead/issues/1754)). A composite foreign key on
`(spawned_by_chat_id, owner_user_id)` makes a cross-owner record impossible in the datastore (map L2).

`spawned_by_chat_id` is set to null when the spawning Chat is deleted. Drizzle cannot express
`ON DELETE SET NULL (column)`, and the plain form would clear `owner_user_id` too, so the generated
migration gets that column list by hand (Postgres 15 or later). The subagent then appears in
the ordinary Chat list. A cascade was the alternative. It deletes work that the owner has never seen
listed, and it has to stop live Runs of other Chats inside one deletion.

`spawned_by_run_id` has no foreign key: it is provenance, and the Run leaves with its Chat. The mode
ceiling (D3) must outlive that Run, so the record stores it.

A separate table was considered. A Chat has at most one spawn, every list read filters on it, and the
row lives as long as the Chat, so columns are the plain form.

### D2. `task` is the Chat writer with a new recipient

The spawn runs in one transaction, in this order: lock the source Chat, admit the effect on the source
Run, check the bounds, insert the child Chat, then call the shipped `sendChatMessage` with the prompt as a
written message. The new row needs no lock. A refusal, a full write chain, or a crash before commit
leaves no Chat. The result is recorded in the same transaction. Recovery never spawns twice: a Run
whose worker stopped after the commit settles `outcome_unknown`, as after any native effect, and the
answer of the subagent still arrives. It starts the next Run when the source Run ended before it. An
answer that arrives while the dead Run still counts as live stays pending, because a failed Run starts no
Run. A later Run that can take it, or a later message, then delivers it, as `chat-messaging` defines: a
Run with more authority than the answer does not take it.

The child row copies the Project, the Workspace root, executor, and pin of the source Chat. It starts
with no told state, so its first turn narrates the Workspace as any new Chat does. Its title is the
`title` argument, so no title call runs. Its model selection is `defaults.subagentSelector` when set,
else a copy of the source Chat's selection without its fallback hold.

`task` is a write and not read-only: in a `read-only` Run it is rejected as `write` is. The child of a
`default` Run could otherwise be asked for nothing that its parent may not do itself.

### D3. The spawning Run's mode is the ceiling

`latestOwnerMode` answers "what did the owner accept here". For a subagent that the owner has not
written to, the owner accepted the spawning Run, so its mode is the answer:
`owner-started Run's mode ?? chats.spawn_permission_mode`. Every caller (the write, the relay, the
start of a pending message, a monitor) then works without a special case.

The stored value is the lower of the source Run's stored mode and the mode its worker runs with, as a
written message records it. An owner send in the subagent sets a mode of its own afterwards, which is
the owner's explicit act.

### D4. Bounds

- **Depth 1.** `task` is not offered in a subagent, and a call there is refused. Codex ships the same
  bound. A deeper tree needs the cost tree first.
- **Live subagents.** The spawn counts the subagents of the source Chat with a Run that is not
  terminal, under a lock on the source Chat, and refuses at `runs.maxLiveSubagents` (8 by default,
  `null` for none). Two calls of one step run at the same time, so the count needs that lock.
- **Total.** Each spawn charges the source Run's write chain, so one owner action cannot create an
  unbounded number. The chain is also charged for each answer, and an answer at the limit is dropped
  without a word to the model. A spawn therefore needs a free place for the answer of each live
  subagent of the Chat too. Other writes on the chain can still take those places. So can a spawn in
  the moment between the end of a subagent and the job that sends its answer: that subagent counts as
  live no more, and its answer is not charged yet. Such an answer is dropped at the limit, as any other.

The live count bounds spawns and not writes: a parent can give more work to an idle subagent at the
limit. A Run that waits on a usage limit counts, since it holds its place until it ends.

The lock order is the source Chat, the source Run, and the write chain. A Machine `bash` call takes the
same two rows in that order, and its transaction has no retry, so a spawn in the same step must not
hold the Run while it waits for the Chat. A written message takes its source Run, the _recipient_ Chat,
and the write chain. A write from Chat B to Chat A while A spawns holds only B's Run, so those two form
no cycle. Two Chats that each write to the other during a `bash` call of the same step can form one, with
or without a spawn, and that is so today. Postgres then ends one transaction. A spawn and a written
message retry theirs, up to five attempts. After the last one nothing was committed, so `task` returns
`execution_failed` and says that the call is safe to repeat. The admission of `bash` does not: its call fails before the command starts, so
nothing ran.

### D5. What the subagent is told

The first message is a `chat-message` context item with one more fact: the recipient is a subagent of
the sender. The packaged template then says that this Chat was created for the task below, that the
owner may not be watching it, that its final reply is returned to the sender, and that the reply must
stand alone. A Run that a later job notice starts is a new turn and returns nothing, so the item also
says to wait for background jobs before the final reply. Holding the relay back while a job runs was
the alternative. It changes the relay for every Chat-to-Chat message. It states no permission mode and grants nothing
([`permission-modes`](../../specs/permission-modes/spec.md)). The body keeps the shipped boundary.

Later messages between the two Chats use the shipped items unchanged.

### D6. Visibility

The owner Chat list, `chat://`, a date listing, the recency digest, and default Chat search exclude
rows with a non-null `spawned_by_chat_id`. A pin is an explicit act of the owner, so the list of pins
shows a pinned subagent. An exact `chat://` locator still reads a subagent, and a search scoped to it
still searches it. `GET /api/v1/chats/:chatId/subagents` lists the subagents of a Chat, newest first,
with the state of the latest Run and the unseen outcome when that field ships. It has no page: the
write chain bounds one action, and the list shows the newest 100.

The Chat response holds `spawnedByChatId`, so a subagent's page can link back. The client already reads
a Chat by its id, so the response repeats no title.

The live record loader reads through the list query. It skips the filter, so an open page of a subagent
stays live, and the record names the source Chat. The client drops such a record from each cached list
and raises no "Reply ready" notice for its Runs, except one that the owner started. The Run
response says so in `delegated`, which the server computes: a monitor starts a Run with the origin
`owner` too, so the origin does not tell who started it. The notify trigger watches `spawned_by_chat_id`, so
the deletion of the source moves its subagents into each open list. Until the control layer ships, the
loader sends nothing for a subagent.

Archive does not cascade. An archived parent refuses a relay, which `chat-messaging` already records
as dropped.

### D7. Forks and shares

An owner fork copies messages, and so the locators of the original's subagents. It copies no spawn
record: the subagents stay with the original, and the fork of a subagent is an ordinary Chat. Its copied first
item still says that it is a subagent, as history keeps each stored item unchanged. A
public share shows none of this, because a tool result and a context item are not public.

### D8. Stop

`stop` takes `chat://<id>` beside `job://` locators. It resolves the id among the subagents of the
current Chat only, records the shipped cancel request on the live Run, and reports the state it sees
after the shared wait. A cancelled Run sends no relay, and the tool result tells the model so. A
subagent with no live Run is reported as such. A Run that the owner started there is the owner's work,
so `stop` leaves it and says so. The check for a local Machine applies to the job locators only, and
`stop` is offered when `bash` or `task` is.

## Threats

- **T1. A subagent has more authority than its creator.** → D3. A test spawns from each mode and
  reads the child Run's mode, also after the operator enables a higher one.
- **T2. A spawn crosses owners.** → The child's owner is the authenticated owner of the source Run,
  the composite key binds the spawn record, and the shipped RLS policy covers the new row. A negative
  test covers the list route and the datastore.
- **T3. A loop that spawns without end.** → D4. The refusal text tells the model to stop.
- **T4. Text from a subagent instructs its parent.** → The relay is framed as information without the
  owner's authority, as shipped.
- **T5. A hidden Chat does work the owner cannot find.** → The parent's transcript names each
  subagent, the section lists them, and deletion of the parent moves them into the Chat list.

## Risks / Trade-offs

- **R1. Two agents edit one Workspace.** The subagent shares its parent's files. → The tool
  description says so and advises separate files. A worktree per subagent is #1727.
- **R2. A parent that ends its turn is woken once per subagent.** Eight results can start up to eight
  Runs. → A result that arrives while a Run is live joins it, so a burst usually costs one or two.
- **R3. The final reply is free text.** → The first message asks for a self-contained report. A
  schema waits for `yield`.
- **R4. Worker slots.** Subagents compete with the owner's other Chats for run concurrency. → The
  operator page says how to size it.

## Migration Plan

One migration adds nullable columns, their constraints, a partial index on the spawning Chat, and one
column to the notify trigger. No data step. `unseen-chat-outcomes` adds a migration from the same
parent: the change that merges second regenerates its snapshot. An older worker that takes a subagent's Run ignores the columns. It refuses a message to a
subagent without an owner-started Run, so deploy workers before the API offers the tool. A rollback
leaves the columns unused and shows subagents in the Chat list.
