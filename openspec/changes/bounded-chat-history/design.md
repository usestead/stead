# Design

## Context

See [proposal.md](proposal.md) for the motivation. Facts, read at `8b84a5cec9`:

- **The read.** `GET /chats/:id/messages` returns up to `limit` whole rows
  before `beforeSeq`, or ending at `targetSeq`
  (`chats.service.ts` `loadHistoryWindow`). `toChatMessageResponse` strips
  retained bytes and provider metadata, and returns every other field.
- **Stored parts.** `messages.parts` is one `json` array. One tool part holds
  the call and its result, so a cut between parts cannot separate them. A stored
  tool part has a `toolCallId`; over 2,190 recent messages none repeats inside a
  message.
- **Stored parts change in place.** A dispatch resets the reply to no parts, a
  running reply is written through as it grows, and Continue and Regenerate
  reuse the row (`running-reply-repository.ts`, `messages-repository.ts`). A
  context item can be inserted into a user message before its Run dispatches.
- **SQL cannot project fields.** On Postgres 17, `->` and `->>` fail on a `json`
  value that contains `\u0000`, and 25 stored messages contain one.
- **The web keeps history in the live log.** The transcript renders the chat
  engine's log. `adoptServerHistory` lets stored rows in only when their `seq`
  range grows or a reply changes Run. It ignores more parts at the same `seq`.
- **Closed tool rows read the input.** Each renderer parses the full input or
  output schema to build its one-line summary: `edit` needs `oldText` and
  `newText` present to show a path, and `bash` needs `stdout` and `stderr`
  present to show an exit code. No closed row reads an output excerpt, a
  duration, or a diff count.

Measured read-only over the newest 40 messages of 275 Chats (2,190 messages):
the first page is at most 3.6 MB now and 495 kB with D1 to D4. A label is
948 B at p50 and 2.3 kB at most. Six messages exceed 256 KiB after D1.

## Prior art

Read in source at the named commit unless marked; nothing was run.

| Product                                                             | Unit inside a turn                 | Page budget                       | Tool bodies                                             |
| ------------------------------------------------------------------- | ---------------------------------- | --------------------------------- | ------------------------------------------------------- |
| [bb](../../../docs/research/harnesses/bb.md) `55819e96`             | row, by index in a pinned snapshot | 4 MiB, 1,500 rows                 | output deferred over 1,000 characters, arguments inline |
| [T3 Code](../../../docs/research/harnesses/t3-code.md) `0bee2e3f`   | item, by item id                   | 1 MiB, 500 items                  | output omitted, input summarized, one item read         |
| [Codex](../../../docs/research/harnesses/codex-cli.md) `cfbdbdcc`   | item, by item id                   | none found                        | output deferred on request, `thread/items/read`         |
| [Paseo](../../../docs/research/harnesses/paseo.md) `355ff467`       | row, by sequence                   | 512 KiB, 200 rows                 | cut to 64 KiB, no full read found                       |
| [OpenClaw](../../../docs/research/harnesses/openclaw.md) `e3e3448b` | none: whole messages               | 512 KiB; its web asks for 256 KiB | cut previews; `chat.message.get` returns the message    |
| [OMP](../../../docs/research/harnesses/oh-my-pi.md) `ec0a1a52`      | none: whole messages               | 768 KiB                           | none found                                              |

Four of the six page inside a turn, and none cuts inside one item. This design
takes that rule, the explicit "deferred" flag, and the 256 KiB budget of
OpenClaw's web client. It rejects OpenClaw's placeholder for an oversized
message, because the owner would lose the reply that this change exists for.

## Goals / Non-Goals

Goals:

- A bounded first page for every Chat, also when one reply is very long.
- No visible loss: each part, action, and copied text stays reachable.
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

A preview must never look like a result. The tool row shows its body only when
`bodyDeferred` is absent or the body is loaded. Tool rows get an explicit
"not loaded" state, because an absent output renders as "Running…" today.

### D2. One read returns one tool body

`GET /api/v1/chats/:chatId/messages/:messageId/tool-calls/:toolCallId` returns
`{ input, output, errorText }`. The address is the `toolCallId`, not an index,
so it stays correct when a reply grows. After a Regenerate the old call is gone
and the read is not found; the web then reads the history again.

The read runs through `tenantDb.runAs` and joins message to Chat to owner, as the
history read does. It applies the same two strips. The web caches it under a key
outside `messages(chatId)`: code in `active-runs.ts` treats every query below that
key as history pages. An unused body leaves the cache after five minutes, so
memory returns to its closed-step level.

Context text has no body read yet, because nothing shows it. This changes one
decision in #2455 ("one contract covers tool bodies and context text"): the
history omits the text now, and #464 adds the read when it adds the display.
Reasoning stays inline by the owner's decision of 2026-12-31.

### D3. The cursor is opaque and the server says when history ends

`olderCursor` replaces `beforeSeq` on the owner API. The web today infers the
start of the Chat from a page with fewer than `limit` rows, which is false as
soon as bytes end a page. `null` states it.

The cursor encodes a `seq`, and inside a message also a part position and a
digest (D5). It is unsigned: the server parses it strictly, and the owner scope
of the request decides what it can reach. The public share keeps `beforeSeq`; it
returns text only and has another access path.

### D4. A page takes whole messages, and cuts only a message over the budget

The server reads rows newest first in small batches and stops when the page
holds 256 KiB. A message at or under the budget is never cut, so a page is under
512 KiB plus, at most, one part. Batches also stop the API from loading rows that
the page does not use.

Alternative: cut at exactly 256 KiB. It makes fragments common: 18 cuts in the
14 heaviest Chats instead of a cut only in the six messages over the budget.
Partial replies are the costly state in the web, so they stay rare.

### D5. A fragment cursor carries a digest of the parts before it

A position is only valid while the parts before it are the same. The digest is
SHA-256 over the stored parts before the cut. A reply that grows at its end keeps
the digest; a Regenerate, a Continue, or an insertion before the cut changes it,
and the API answers `409`. The web then resets the query to the newest page.

Alternatives: a stable id on every part (T3 Code, Codex) needs a change to stored
parts and a backfill; a pinned snapshot (bb) needs server state. A digest needs
neither. It costs about 50 ms for a 1.9 MB reply, once per cut page.

### D6. Fragments merge before adoption

`toChatHistory` merges fragments of one message id into one row with the lowest
`partOffset`. Adoption compares coverage as the pair (`seq`, `partOffset`) in
place of `seq`. React keys use `partOffset + index`, so a step keeps its identity
and its open state when earlier parts arrive. The scroll anchor and the load
sentinel follow the first loaded part, not the oldest message id.

"There is more above" is message metadata, never a synthetic part: an unknown part
type prints debug text.

### D7. A finished live reply waits for its whole stored copy

The live log holds every part of the reply that just ran. Adoption of a fragment
would remove what the owner is looking at. The web therefore follows
`olderCursor` until the fragment is whole, and then adopts. Labels keep this
small: the largest stored reply is under 500 kB as labels. If a read fails, the
live row stays and the next history read tries again.

For a step that is open at that moment, the web seeds the body cache from the live
part, so its content does not blink.

### D8. Whole-reply facts travel with every fragment

Each assistant message carries `toolCallSummary: { hasSettledCall,
nonReadOnlyTools }`, computed from all stored parts with the rule that
`turn-action-rules.ts` has now. The web uses only this field for stored replies.
Without it, Regenerate would not warn about an `edit` that is not loaded, which is
a data-loss risk and not only a display fault.

Copy walks the older fragments of that message, then writes the clipboard. Safari
accepts an asynchronous clipboard write only when it starts inside the click, so
the click passes a promise to `ClipboardItem`. Export follows `olderCursor` until
`null`, without the current limit of 20 pages, because pages are now smaller.

## Threats

| Threat                                                  | Control                                                      | Proof                                 |
| ------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------- |
| A user reads a tool body of another owner               | owner scope and RLS on the body read; one closed not-found   | negative integration test             |
| A body read mixes two Chats of one owner                | the query binds message to Chat                              | negative integration test             |
| A forged cursor widens the read                         | cursor holds no owner or Chat; the route and identity decide | cross-owner cursor test               |
| A body read returns retained bytes or provider metadata | the same strips as the history read                          | response test with both fields stored |
| A public share exposes a body                           | no route under the shared path; owner scope on the new one   | public Chat test                      |

## Risks / Trade-offs

- **A step takes one request to open.** Large bodies only; small ones stay inline.
- **A 200-character path or pattern is cut in the closed row.** The open step shows
  it in full.
- **The digest adds CPU time to a cut page.** Six of 2,190 messages need it now.
- **Each loaded page is read again after an invalidation**, as today. #2514 owns it.
- **Reasoning is the largest inline content** after D1, about 44% of what remains.
  The page budget bounds it.

## Rollout and rollback

The API and the web deploy together. No stored data changes, so a revert of the
code is a full rollback. A tab that was open during the deploy sends `beforeSeq`,
gets a `400`, and recovers on reload.

## Open Questions

None that block the approval. The implementation confirms that live and stored part
positions match for a Continue Run, where display-only parts such as a retry notice
can exist only in the live log. D7 does not depend on it, because adoption replaces
the whole row.
