# Design

## Context

See [proposal.md](proposal.md) for the motivation. What constrains the approach:

- A Chat has at most one Run that is not terminal (`runs_chat_inflight_unique`), so its Runs never
  overlap and `created_at` orders them, with the id as a tie-break. Postgres assigns that time.
- `finished_at` comes from the clock of the worker process (`markFinishedUpdate`), so two finish
  times of one Chat can be out of order when two workers disagree.
- The live hub turns a NOTIFY pointer into one owner-scoped record read. `chat.upserted` carries the
  item that `GET /api/v1/chats` returns. A `run` notification has no Chat id; a `run_event`
  notification has one, and each terminal writer appends `run.<status>` in the transaction that
  ends the Run.
- Some transactions lock the `chats` row before `runs`, and Chat deletion locks them in the
  opposite order. A write that locks both rows can deadlock with one of them.
- `chats.updated_at` orders the Chat list.

### Prior art

- **OpenClaw** at
  [`5b47b61e`](https://github.com/openclaw/openclaw/blob/5b47b61eec38f37947e0d7e5b4f08008c9830672/src/shared/session-unread.ts)
  stores `lastReadAt` for a session and derives `unread` by comparing it with `lastActivityAt`. Its
  [attention rule](https://github.com/openclaw/openclaw/blob/5b47b61eec38f37947e0d7e5b4f08008c9830672/ui/src/lib/session-attention.ts)
  drops a failure whose end is not after `lastReadAt`. Its acknowledgement can carry an expected
  marker, so a stale client does not clear a newer mark.
- **Paseo** at
  [`355ff467`](https://github.com/getpaseo/paseo/blob/355ff467efad0e4498da3ee1ed0329d47dc56d79/packages/app/src/hooks/use-agent-attention-clear.ts)
  clears attention only when the agent's screen is focused, the app is visible, and its data is ready.
- **[Orchestrator.inc](../../../docs/research/harnesses/orchestrator.md)** computes its display
  status from durable facts at read time and never stores it.
- **[OMP](../../../docs/research/harnesses/oh-my-pi.md)** has no multi-Chat list to compare.

Stead takes the derived status, the conditional acknowledgement, and the visibility rule. It
replaces the timestamps with a Run id (D2).

## Goals / Non-Goals

**Goals:** one answer per Chat on every device; no mark cleared for an outcome that no page showed;
no second copy of a Run's status.

**Non-Goals:** a general attention queue, a notification service, and any change to how a Run ends.

## Decisions

### D1. Derive the outcome, store only the marker

`unseenRun` is the Chat's latest Run of kind `turn` when that Run ended `completed`, `failed`, or
`expired` and is not the Run in the marker. `expired` reads as `failed`. A `cancelled` latest Run
gives `null`: the owner stopped it, or a newer request replaced it. This is the rule of
`resolveTerminalRun` today, moved to the server.

A monitor wake that finds nothing left to report also ends `completed`, with no reply, and it leaves
a mark. That is today's behavior too. A rule for it would make the mark depend on message rows.

A stored `unseen_outcome` column on `chats` was the alternative. Every terminal writer would have to
set it, and each new Run would have to clear it. A missed writer leaves a wrong mark until someone
finds it. A derived value has no such writer.

### D2. The marker is a Run id, not a time

A time marker needs `finished_at` to increase within a Chat, and it does not when worker clocks
differ: a mark can be lost. An id compares for equality only.

The write is conditional. The marker moves to Run R only when R is the latest `turn` Run of the Chat
and is terminal. A request that names an older Run is late: a newer Run already replaced that
outcome, so the request succeeds and changes nothing. A transaction-scoped advisory lock on the user
and the Chat covers the check and the write, so a delayed request cannot overwrite a newer mark.

### D3. A table keyed by user and Chat

`chat_seen_markers (user_id, chat_id, seen_run_id)` with the primary key `(user_id, chat_id)`. What a
user has seen belongs to the pair, as a pin does. A column on `chats` would be cheaper today and
wrong when a Chat has a second reader. It would also take the `chats` row lock that a send needs.

`user_id` and `chat_id` are foreign keys with `on delete cascade`. `seen_run_id` has none, for two
reasons. A Run leaves only with its Chat, which removes the marker too. A key to `runs` would also
make this write lock `chats` and then `runs`, against the order that Chat deletion uses.

Forced RLS admits a row when `user_id` is the current user, and a write also needs a Chat that the
user can see. `runAsPublic` has no identity and matches nothing, so a public share never shows a
marker.

### D4. The baseline of existing Chats

Without a marker, every Chat with a finished Run would light up at the first deploy. The migration
therefore inserts a marker at the latest `turn` Run of each Chat that has one. A Run that is live
during the migration gets a marker too, and its outcome then reads as seen; the cost is one missed
mark per live Chat, once.

New Chats need no row: the first finished Run is unseen until a page shows it. An owner fork copies
no Runs, so it starts with no outcome and no marker.

### D5. Live delivery reuses the Chat record

Three events change `unseenRun`:

- A Run ends. The hub already receives `run_event` notifications with a Chat id. A `run.<status>`
  event that ends a Run now also requests the Chat record, coalesced by the existing `chat:<id>`
  key. No trigger changes.
- A turn Run starts, which makes the value `null`. A send touches the Chat and so sends its record,
  but a Run that a job notice or a monitor starts does not. `run.created` therefore requests the
  record as well.
- The marker moves. A trigger on `chat_seen_markers` sends the existing `chat` pointer. The write
  updates a row only when the id differs, so a repeated acknowledgement sends nothing.

Neither touches `chats.updated_at`, so a Chat does not jump in the list because someone opened it.

### D6. What the client treats as seen

The Chat page acknowledges the turn Run R when all of these hold:

1. The document is visible and has focus. The marker is shared by every device, so a window that
   stays open on an unattended desk must not clear the phone's mark.
2. The page shows how R ended. Either it shows the newest window and the history's latest Run is R,
   ended; or its loaded messages hold a reply of R.
3. The Chat record names R as unseen. When no loaded record has the field, the page acknowledges the
   latest Run of its history if that is an ended turn Run.

The history's `latestRun` can be a compaction Run: a queued `/compact` starts one in the transaction
that ends R. The reply of R is then the evidence. The compaction alone is none: the live Chat record
can name a newer turn before the page reads its history again. A page opened on a `#msg-N` address
holds an older window, where `latestRun` says nothing about what the owner saw, so only a loaded
reply of R counts. A link to such an address mounts the newest view for one pass before its window
replaces it; that pass reports nothing.

Rule 3 keeps an ordinary open free of a write. A single-Chat read has no `unseenRun` field, and
absent means unknown, not seen. A phone that opened a link has no list in its cache, and the server
ignores a redundant request.

The row of the open Chat shows no `failed` or `unread` mark. The record that names R can arrive
before the acknowledgement clears it, and a mark that flashes on a reply the owner is watching is
noise. The mark returns when the owner leaves a Chat whose outcome no page showed.

The client clears the mark in its cache at once. If the request fails, the next list read restores
the mark, and the page does not try again until it gains focus or visibility again, or another Run
ends. A retry on each render would loop.

An owner action "mark as unseen" is left out. With an equality marker it needs one more stored fact,
or it fights rule 1 while the Chat is open, which OpenClaw solves with a separate `markedUnreadAt`
and a client guard. Add it when an owner asks for it.

### D7. The Unseen view filters loaded lists

`GET /api/v1/chats` returns every Chat of its filter without pages, and the sidebar already loads
the pinned list and the active list. The view filters those two in the client. A server filter would
add a query mode that no caller needs. Archived Chats stay out of the view and of the shortcut: to
archive a Chat is to put it away. The pinned list includes archived pins, so the filter tests
`archivedAt` and does not rely on the list.

The shortcut and the palette entry open the first unseen Chat after the current one in the order the
sidebar shows, and wrap around. The visit acknowledges it, so repeated use walks through all of them.

### D8. The seen position is a message and a count of parts

The position is `(seen_seq, seen_parts)` in the row of the marker: every message before `seen_seq` was seen, and also the first `seen_parts` parts from message `seen_seq` on. A reply with 12 parts at sequence 8 that was seen to its end gives `(8, 12)`. A live reply after the owner's message 9 gives `(9, 5)` after five parts, because a message of the owner holds no part that counts. When Continue adds parts to the reply at sequence 8, its first new part is part 13, and the line stands there. Continue can also drop parts at the end of the reply first. When it keeps 9 of the 12, the transaction that stores the kept parts lowers the position to `(8, 9)`, so the line stands before the first of the new parts. This is the only move back, and no client can ask for it. It is one line and no set of
marks. What is above it was seen, and what is below it is new.

A live reply has no message sequence, and its stored row can hold parts that the stream did not send,
such as context items and notices. An index into `parts` can thus name another part after the Run ends.
The count therefore includes only the parts of the model: text, reasoning, and tool calls. Both shapes
hold these in the same order. A test runs one event log through both and compares the counts. A cut after
a failed send can remove parts, and the position then stops at the end of the reply.

Messages of the owner are never new. A Regenerate writes a reply with a higher sequence, which is new.

The alternative was a mark for each part. It allows gaps, such as seen, new, seen, that no reader makes on
purpose, and it writes a row for each part.

The position has its own route, `PUT /api/v1/chats/:id/seen-position` with `seq` and `parts`. The route of the marker takes only an ended Run, and a position moves while a Run is live. The write only moves forward, so a late request of another device changes nothing. It does not send a live
record: a line that moves on the desktop while the owner reads there helps nobody.

### D9. The line stays for one visit

The page reads the position once, when the Chat opens or when the page gets the attention of D6 again. The
line stays there until the next such moment. New content that arrives while the owner reads gets no line.

The Chat opens at its end, as today. An agent puts its conclusion last, and a Chat that opens at the line
would often show tool calls. A button at the top names the line while it is above the view. It takes the
place of the button to the previous own message until the line is reached.

The page moves the position to the end when the end is on the screen and rule 1 of D6 holds. An open Chat
thus counts as seen, as its sidebar mark does. An owner who leaves during a Run finds the line where they
left. When the older window does not hold the line, the button loads it first.

`GET /api/v1/chats/:id/messages` returns the position with the newest window. The migration of D4 also sets it to the end of the last message of each Chat, with the count of its parts, so no old Chat opens with a line.

## Risks / Trade-offs

- **R1. A mark is cleared for a reply the owner did not read.** The clear reaches every device, so
  this costs more than it does today. → The rule needs focus, visibility, and the ended Run on the
  page. What remains is a focused window with nobody at it. A dwell timer or an idle timer would
  narrow that and guess instead.
- **R2. The derived value costs a probe per Chat on each list read.** → One lateral query, one
  `runs_chat_created_idx` probe per Chat, in one round trip. Layer 1 records the plan and the time
  at 500 Chats and 10,000 Runs.
- **R3. Another owner learns that a Run exists.** → The route answers 404 for a Chat or a Run
  outside the owner's scope, and an isolation test covers read and write.
- **R5. The line is lost when the owner opens a Chat and leaves without scrolling up.** → This is the
  rule of a messenger, and it follows from a Chat that opens at its end. To hold the line until the
  owner passes it would keep a mark on a Chat that they answered.
- **R4. One more notification per finished Run.** → One coalesced record read for a connected owner,
  none otherwise.

## Migration Plan

One migration creates the table, inserts the baseline with `FORCE` lifted on `runs`, forces RLS on
both tables, and adds the trigger. The new table is forced last, because the insert has no user
identity. An older API process ignores the table. A rollback leaves an unused
table. No operator step is needed.
