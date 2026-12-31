# Proposal

## Why

Opening a Chat downloads everything its newest 40 messages store: up to 3.6 MB
on one installation, mostly tool output that the owner never opens. That page
ends by message count, so one long reply makes it as large as it likes. Tracked
in [#2455](https://github.com/usestead/stead/issues/2455).

## What Changes

- **BREAKING (owner API):** a large tool call arrives in the history as a
  label: its name, state, intent, and a short preview of its input and output.
  The web loads the full body when the owner opens the step.
- **BREAKING (owner API):** the history omits the model-facing text of context
  items. A new owner read returns that text, so it stays inspectable.
- A page takes whole messages, newest first, and ends once it holds 256 KiB.
  The response states whether older messages exist, because a short page no
  longer means the start of the Chat.
- The web loads older messages when the page does not fill the screen, and it
  finds the latest turn when the page holds only its reply.
- An export reads the whole Chat, or fails without a file.

Decisions of 2026-12-31 (Leo): reasoning text stays inline; this change covers
the history read only; and a page that starts inside a reply is deferred to
[#2515](https://github.com/usestead/stead/issues/2515), because it saves little
today and adds most of the risk.

Acceptance: over the newest 40 messages of the 275 Chats of that installation, a
prototype of these rules changes the first page as follows.

| Bytes of message parts | p50   | p90    | p99    | max    |
| ---------------------- | ----- | ------ | ------ | ------ |
| Now                    | 81 kB | 741 kB | 2.0 MB | 3.6 MB |
| Prototype              | 22 kB | 266 kB | 358 kB | 743 kB |

Known limit: one reply arrives whole. A reply of 2,000 steps is about 2 MB as
labels, against about 5 MB now.

Non-goals, each with its own issue:

- Pages that start inside a reply (#2515).
- One identity and one part shape for the live reply and its stored row
  ([#2512](https://github.com/usestead/stead/issues/2512)). The live stream
  still carries full bodies.
- Display of context item text
  ([#464](https://github.com/usestead/stead/issues/464)) and context items on
  the live stream ([#1040](https://github.com/usestead/stead/issues/1040)).
- One status read for an open Chat and a bound on the jobs list
  ([#2513](https://github.com/usestead/stead/issues/2513)); conditional history
  reads and a server render of only the visible tail
  ([#2514](https://github.com/usestead/stead/issues/2514)).
- Any change to `messages.parts`, to replay, or to what a model receives.

## Capabilities

### New Capabilities

- `owner-chat-history`: the owner's byte-bounded history read, tool bodies and
  context text on demand, and how the transcript uses them.

### Modified Capabilities

- `conversation-reads`: a target read returns a byte-bounded page rather than a
  fixed-size one.
- `tool-calling`: the owner history keeps the intent, and the tool body read
  returns the original input when the history holds a preview.
- `media-attachments`: a thumbnail is in the history or in the tool body read,
  and both new reads remove retained bytes.

## Impact

- API: `GET /api/v1/chats/:id/messages` changes its response. Two new owner
  routes return a tool body and the context items of a message. OpenAPI and the
  web client are regenerated.
- Web: tool rows, history query, scroll loading, turn actions, and export.
- Database: none. No migration and no backfill.
- Security: two new owner-scoped reads, each with negative isolation tests.
