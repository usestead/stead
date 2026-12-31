# Design

## Context

See [proposal.md](proposal.md) for the motivation. Facts, read at `8b84a5cec9`:

- **The read.** `GET /chats/:id/messages` returns up to `limit` whole rows
  before `beforeSeq`, or ending at `targetSeq`
  (`chats.service.ts` `loadHistoryWindow`). `toChatMessageResponse` strips
  retained bytes and provider metadata, and returns every other field. A reply
  that is still running is in no owner read (`notRunningReply`).
- **Stored parts.** `messages.parts` is one `json` array. A stored tool part has
  a `toolCallId`; over 2,190 recent messages none repeats inside a message.
- **SQL cannot project fields.** On Postgres 17, `->` and `->>` fail on a `json`
  value that contains `\u0000`, and 25 stored messages contain one.
- **Closed tool rows read the input.** Each renderer parses the full input or
  output schema to build its one-line summary: `edit` needs `oldText` and
  `newText` present to show a path, and `bash` needs `stdout` and `stderr`
  present to show an exit code. No closed row reads an output excerpt, a
  duration, or a diff count.
- **The web infers the start of a Chat.** `olderPageParam` stops when a page has
  fewer rows than it asked for. Scroll loading waits until the reader leaves the
  bottom, which content that fits the screen never allows.
- **The web finds a turn by its user row.** Turn actions, the hidden old reply, and
  the match of a live reply with its stored copy all read the user row before a reply
  (`turn-action-rules.ts`, `history-adoption.ts`). On a page that holds only the
  reply, Regenerate removes it and then fails with "Cannot send an empty chat
  request" (`ag-ui/chat.ts`, `transport.ts`).

Sizes were measured read-only over the newest 40 messages of 275 Chats. A label
is 948 B at p50 and 2.3 kB at most.

## Prior art

Read in source at the named commit; nothing was run.

| Product                                                                | Page                                              | Tool bodies                                          |
| ---------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------- |
| [OpenClaw](../../../../docs/research/harnesses/openclaw.md) `e3e3448b` | whole messages, 512 KiB; its web asks for 256 KiB | cut previews; `chat.message.get` returns the message |
| [OMP](../../../../docs/research/harnesses/oh-my-pi.md) `ec0a1a52`      | whole messages, 768 KiB                           | none found                                           |
| [bb](../../../../docs/research/harnesses/bb.md) `55819e96`             | rows inside a turn, 4 MiB                         | output deferred over 1,000 characters                |
| [T3 Code](../../../../docs/research/harnesses/t3-code.md) `0bee2e3f`   | items inside a turn, 1 MiB                        | output omitted, input summarized, one item read      |
| [Codex](../../../../docs/research/harnesses/codex-cli.md) `cfbdbdcc`   | items inside a turn, 25 by count                  | output deferred on request, one item read            |
| [Paseo](../../../../docs/research/harnesses/paseo.md) `355ff467`       | rows inside a turn, 512 KiB                       | cut to 64 KiB, no full read found                    |

This design takes OpenClaw's page of whole messages and 256 KiB, and the explicit
"deferred" flag with one item read of T3 Code, bb, and Codex. It rejects OpenClaw's
placeholder for an oversized message: the owner would lose the reply.

## Goals / Non-Goals

Goals:

- A first page whose size follows what the owner sees, for every Chat today.
- No visible loss: each body, action, and exported text stays reachable.
- One projection for all tools, MCP tools included.

The non-goals are in the proposal.

## Decisions

### D1. The label is a generic preview, not a table of tools

`toChatMessageResponse` replaces the input, output, and error text of a large
tool part with previews (limits in the spec) and sets `bodyDeferred: true`. The
shape of the input survives, so the existing renderers build the same summaries
from it, and an MCP tool needs no entry anywhere.

Alternative: the server builds a summary per tool. It is smaller on the wire,
but it copies the header rules of about 16 renderers into the API, and each new
tool then changes two places. Rejected on DRY.

The 4 KiB limit covers the previews only, because other stored fields, such as a
list of derived permission decisions, stay as they are. Nested input values go first, so the command and `exitCode` survive: the closed row keeps its summary, and a failed command never looks successful.

A preview must never look like a result. The tool row shows a body only when
`bodyDeferred` is absent or the body is loaded. Tool rows get an explicit
"not loaded" state, because an absent output renders as "Running…" today.

### D2. Two reads return what the history leaves out

- `GET /api/v1/chats/:chatId/messages/:messageId/tool-calls/:toolCallId?runId=`
  returns `{ input, output, errorText }`. A Regenerate reuses the message row, and
  some providers number their call ids from the start of each response, so the
  message and the `toolCallId` alone can name a different call later. The request
  therefore names the Run from the reply's usage, and another Run gives not found.
  The web then reads the history again. A reply that records no Run is read without
  `runId`.
- `GET /api/v1/chats/:chatId/messages/:messageId/context-items` returns the
  context items of one message with their text. No screen uses it yet. It exists
  because `chat-recency-digest`, `project-context`, and `model-system-prompts`
  promise that the owner can inspect the exact text, and the history is the only
  read that gives it today. #464 displays it.

Both use `MessagesRepository.findById`, which joins message to Chat to owner,
runs under RLS, and hides a running reply. Both apply the strips of the history
read. The web caches a body by message, Run, and call, under a key outside
`messages(chatId)`, because `active-runs.ts` treats every query below that key as
history pages. An unused
body leaves the cache after five minutes.

### D3. A page takes whole messages until it holds 256 KiB

The server reads rows newest first in small batches, projects them, and stops
when the page holds the budget. Batches also keep the API from loading rows that
the page does not use. A page is under 256 KiB plus the message that reaches the budget and, for a reply, the message that it answers (D4).

`beforeSeq` stays the cursor. The response adds `hasOlder`, from one more row than
the page needs. Before the first production deployment the API and the web change
together, so #2515 can change the cursor later without a compatibility path.

Alternative: pages that start inside a reply. Measured after D1, it lowers the
largest first page from 743 kB to 495 kB and p99 from 358 kB to 337 kB. It needs
new rules for adoption, React keys, scroll anchoring, stale positions, Copy,
export, and the Regenerate warning. #2515 keeps those findings.

### D4. A page keeps a reply with the message that it answers

When a reply reaches the budget, the server adds the message in its `inReplyTo`,
which is the row before it. A steer makes the delivered message the message of the
Run, so this holds for each segment. `limit` has priority: a
page that is already full by count ends with the reply. The web asks for 40
messages, so the latest turn always has room; only an older turn can lose its message
to the next page, as today. Every rule in the web that reads the user row then works
unchanged for the latest turn.

Alternative: match by `inReplyTo` in the web, with no user row. It touches five
functions, and a compacted turn also needs the checkpoint boundary, which such a
page may not hold.

### D5. The live reply seeds the body cache

When a stored reply replaces a live one, an open tool row would change from a full
body to a label. Adoption writes the live bodies of the deferred calls into the cache
under the stored message id, so an open row reads them at once.

A row can still close at that moment, as today, when the stored reply holds an
instructions chip that the live stream never sent: part indexes shift and React
mounts the group again. #2512 owns that, because it needs one part shape.

### D6. Export walks every page

Export follows `beforeSeq` while `hasOlder` is true. The current limit of 20 pages
goes away: byte-bounded pages are smaller, so the limit would cut more Chats, and
it already drops messages without a notice. The public share page uses the same
walk without `hasOlder`; it keeps its rule of a short page.

### D7. Short pages need three changes in scroll loading

Byte-bounded pages end the assumption of `chat-load-older.tsx` that a page with
older history is taller than the screen.

- The loader also runs while the content does not overflow. It waits while a reply
  streams, because adoption then ignores stored rows, and it
  allows one automatic load for each successful read. A page that adds no row is a
  successful read, and so is a read that cancelled the load, so the next load can
  run. A failed load is not one, so it cannot loop.
- The correction after a prepend reads the real bottom lock of the scroll library,
  not its "near the bottom" value. Content that fits the screen always counts as
  near, and a linked message would leave the view.
- The observer starts again when a load settles. After a refetch the same number of
  pages can cover fewer messages, so a load can add nothing new.

## Threats

| Threat                                                    | Control                                                     | Proof                           |
| --------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------- |
| A user reads a tool body or context text of another owner | owner scope and RLS; one closed not-found                   | negative integration tests      |
| A read mixes two Chats of one owner                       | the query binds message to Chat                             | negative integration test       |
| A read returns retained bytes or provider metadata        | the same strips as the history read                         | response tests with both stored |
| A public share exposes a body                             | no route under the shared path; owner scope on the new ones | public Chat test                |

## Risks / Trade-offs

- **A large step takes one request to open.** Small ones stay inline.
- **A path or pattern over 200 characters is cut in the closed row.** The open step
  shows it in full.
- **A very long reply still arrives whole**, at about 1.1 kB per part. #2515 owns it.
- **Reasoning is the largest inline content** after D1, about 44% of what remains.
- **Each loaded page is read again after an invalidation**, as today. #2514 owns it.

## Rollout and rollback

The API and the web deploy together. No stored data changes, so a revert of the
code is a full rollback. A tab that was open during the deploy shows a preview as
if it were the full body until it reloads.

## Open Questions

None.
