# Proposal

## Why

Opening a Chat downloads everything its newest 40 messages store: up to 3.6 MB
on one installation, mostly tool output that the owner never opens. A page is
bounded by message count, and one reply can hold hours of work, so no count
bounds a page. Tracked in
[#2455](https://github.com/usestead/stead/issues/2455).

## What Changes

- **BREAKING (owner API):** a large tool call arrives in the history as a
  label: its name, state, intent, and a short preview of its input and output.
  The web loads the full body when the owner opens the step.
- The history omits the model-facing text of context items. No client shows it.
- **BREAKING (owner API):** a page is bounded by bytes. The response names the
  next older page with an opaque cursor, which replaces `beforeSeq` on the
  owner history. Public shares keep `beforeSeq`.
- A reply larger than one page arrives in fragments, newest first. The
  transcript loads its earlier parts on scroll and joins them into one reply.
- Copy, export, Continue, and Regenerate act on the whole reply, not on the
  loaded part.

Sourced intent: the owner asked to load history "by parts", because the
assistant "can work for hours" in one reply. Decisions of 2026-12-31: reasoning
text stays inline, and this change covers the history only.

Acceptance: over the newest 40 messages of the 275 Chats of that installation,
a prototype of these rules changes the first page as follows.

| Bytes of message parts | p50   | p90    | p99    | max    |
| ---------------------- | ----- | ------ | ------ | ------ |
| Now                    | 81 kB | 741 kB | 2.0 MB | 3.6 MB |
| Prototype              | 22 kB | 263 kB | 337 kB | 495 kB |

Non-goals, each a separate issue or an existing one:

- One identity and one part shape for the live reply and its stored row. The
  live stream still carries full bodies.
- Display of context item text ([#464](https://github.com/usestead/stead/issues/464))
  and context items on the live stream
  ([#1040](https://github.com/usestead/stead/issues/1040)).
- One status read for an open Chat, a bound on the jobs list, a conditional
  history read, and a server render of only the visible tail.
- Reasoning text on demand.
- Any change to `messages.parts`, to replay, or to what a model receives.

## Capabilities

### New Capabilities

- `owner-chat-history`: the owner's paged history read, tool bodies on demand,
  and how the transcript joins and shows partial replies.

### Modified Capabilities

- `conversation-reads`: the owner history uses the opaque cursor, and a target
  read returns a bounded page rather than a fixed-size one.
- `tool-calling`: the owner history keeps the intent, and the tool body read
  returns the original input when the history holds a preview.

## Impact

- API: `GET /api/v1/chats/:id/messages` changes its query and response. One new
  route returns a tool body. OpenAPI and the web client are regenerated.
- Web: history query, adoption into the live log, tool rows, scroll loading,
  Copy, export, and turn actions.
- Database: none. No migration and no backfill.
- Security: one new owner-scoped read. It carries negative isolation tests.
