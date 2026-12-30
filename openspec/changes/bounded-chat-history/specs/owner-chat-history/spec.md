# Spec Delta

## Purpose

The owner reads a Chat in bounded pages. The cost of an open Chat follows what
the owner sees first, not all that the Chat stores.

## ADDED Requirements

### Requirement: A large tool call arrives as a label

In the owner history, a settled tool part is large when its input, output, and error text together are more than 1 KiB. A large tool part MUST carry `bodyDeferred: true` and previews in place of these three fields. All its other fields that the history returns MUST stay unchanged. A small tool part MUST carry its full body and no `bodyDeferred` field.

#### Scenario: A large output is not in the page

- **WHEN** the owner reads a Chat with a `bash` call that has 30 KB of output
- **THEN** its tool part has `bodyDeferred: true`, its state, its intent, and its classification
- **AND** the page does not contain the full output

#### Scenario: A small call is complete

- **WHEN** the owner reads a Chat with a `read` call that has 300 bytes of input and output together
- **THEN** its tool part has the full input and output, and no `bodyDeferred` field

### Requirement: A preview keeps what a closed step shows

An input preview MUST keep the shape of the input. It MUST cut each string to 200 characters and each array to 8 items. An output preview MUST keep only top-level strings, numbers, booleans, and nulls. It MUST cut each string to 200 characters. An error preview MUST be the first 200 characters. A label MUST be at most 4 KiB. If the previews exceed that limit, the label MUST omit them.

#### Scenario: A closed edit step still names its file

- **WHEN** an `edit` call stores a path and 20 KB of replacement text
- **THEN** the closed step shows the path

#### Scenario: A failed command still shows as failed

- **WHEN** a large `bash` result has `exitCode: 1`
- **THEN** the closed step and its group show the failure before the body loads

#### Scenario: A label has a limit

- **WHEN** an MCP call has an input with 5,000 keys
- **THEN** its label is at most 4 KiB

### Requirement: The owner reads one tool body on demand

`GET /api/v1/chats/:chatId/messages/:messageId/tool-calls/:toolCallId` MUST return the full input, output, and error text of one stored tool part. It MUST NOT return retained bytes, provider metadata, or SDK refusal fields. An unknown Chat, message, or tool call MUST give one closed not-found response.

#### Scenario: The full body is returned

- **WHEN** the owner reads the body of a call with a deferred body
- **THEN** the response has the stored input and output in full

#### Scenario: Server-only fields stay on the server

- **WHEN** the owner reads the body of a `read` call that stores retained bytes and provider metadata
- **THEN** the response contains neither

#### Scenario: A replaced reply has no old call

- **WHEN** a Regenerate replaced the reply, and the owner reads a tool call of the old reply
- **THEN** the response is not found

### Requirement: A tool body is isolated by owner

A tool body read MUST get its owner only from the authenticated identity. The datastore MUST enforce that scope. A tool body of another owner MUST give the same response as a tool body that does not exist. A public share MUST NOT give access to a tool body.

#### Scenario: Another owner asks for a tool body

- **WHEN** user B requests a tool body with the exact ids from a Chat of user A
- **THEN** the response is the same not-found response as for random ids

#### Scenario: A mixed address fails

- **WHEN** the owner requests a message of one of their Chats under the id of another of their Chats
- **THEN** the response is not found

#### Scenario: A public Chat does not open its bodies

- **WHEN** a signed-in user who is not the owner requests a tool body of a public Chat
- **THEN** the response is not found

### Requirement: The history omits the text of context items

The owner history MUST omit the model-facing text of each context item. It MUST keep the producer, the form, and the payload. The compaction checkpoint summary MUST stay in its own field. The stored part and the model input MUST NOT change.

#### Scenario: An instructions item is light

- **WHEN** a message stores an instructions item with 100 KB of text
- **THEN** the history returns its files and its form without that text
- **AND** the transcript shows the same chip as before

### Requirement: An opened step loads its body

When the owner opens a step with a deferred body, the web MUST load that body. While it loads, the step MUST show a loading state that is different from a running call. If the load fails, the step MUST show an error and a retry control. A closed step MUST NOT cause a body read.

#### Scenario: The owner opens a step

- **WHEN** the owner opens a step with a deferred body
- **THEN** the step shows a loading state, and then the full result

#### Scenario: A body read fails

- **WHEN** the body read fails
- **THEN** the step shows an error and a retry control
- **AND** the preview is not shown as the full result

#### Scenario: A long Chat opens without body reads

- **WHEN** the owner opens a Chat in which all steps are closed
- **THEN** the web sends no tool body request

### Requirement: A history page is bounded by bytes

The page budget MUST be 256 KiB of serialized message parts. The server MUST take messages from newest to oldest while the page holds less than the budget. A message that is not larger than the budget MUST arrive whole. The `limit` query MUST remain an upper limit on the number of messages. A page MUST contain at least one message when one is available.

#### Scenario: Heavy messages end a page early

- **WHEN** the owner requests 40 messages and the newest 12 fill the budget
- **THEN** the page has 12 messages and a cursor for older messages

#### Scenario: A light Chat fits one page

- **WHEN** a Chat has 20 short messages and the owner requests 40
- **THEN** the page has all 20 messages and no cursor

#### Scenario: The last message may pass the budget

- **WHEN** a page holds 250 KiB and the next older message has 200 KiB
- **THEN** that message arrives whole in the same page

### Requirement: The history names its next older page

Each owner history page MUST have `olderCursor`. It MUST be `null` only when no older content exists. The `before` query MUST accept that value unchanged and return the content directly before the page. The cursor MUST be opaque to clients. It MUST NOT give any authority. The `before` and `targetSeq` queries MUST be mutually exclusive.

#### Scenario: Pages join without a gap or a duplicate

- **WHEN** a client follows `olderCursor` until it is `null`
- **THEN** it receives each part of each message exactly one time

#### Scenario: A short page is not the start of the Chat

- **WHEN** a page has fewer messages than `limit` because of its budget
- **THEN** `olderCursor` is not `null`, and the web can load older messages

#### Scenario: A malformed cursor fails before a read

- **WHEN** `before` is not a cursor that the server can parse
- **THEN** the API rejects the request before it reads messages

#### Scenario: A cursor does not cross owners

- **WHEN** user B sends a cursor from a Chat of user A with the id of that Chat
- **THEN** the response is the ordinary not-found response

### Requirement: A message larger than a page arrives in fragments

When a message is larger than the budget, a page MUST return a fragment of it: its newest parts that are not yet returned. The server MUST add parts until the page reaches the budget. A fragment MUST have at least one part. A part MUST NOT be divided. Each fragment MUST have the message id, the sequence, and all other message fields. It MUST also have `partOffset`, the position of its first part in the message.

#### Scenario: A long reply opens at its end

- **WHEN** the newest reply has 500 parts and is larger than the budget
- **THEN** the first page has its newest parts and a `partOffset` above zero

#### Scenario: A whole message says that it is whole

- **WHEN** a page returns all parts of a message
- **THEN** its `partOffset` is 0

#### Scenario: A call stays with its result

- **WHEN** a page boundary falls inside a reply
- **THEN** each tool call is in the same fragment as its result

### Requirement: A changed message makes its fragment cursor stale

A cursor that points inside a message MUST identify the stored parts before that point. If those parts changed, the API MUST answer with a conflict and MUST NOT return messages. Parts that were added after that point MUST NOT make the cursor stale. After a conflict, the web MUST read the newest page again.

#### Scenario: A Regenerate replaced the reply

- **WHEN** a client holds a cursor inside a reply, and a Regenerate replaces that reply
- **THEN** the API answers the old cursor with a conflict
- **AND** the web shows the new reply without parts of the old one

#### Scenario: A reply that grew keeps its cursor

- **WHEN** new parts are added at the end of a reply after a client read its newest fragment
- **THEN** the older cursor returns the parts directly before that fragment

### Requirement: The transcript joins the fragments of a message

The web MUST show the fragments of one message as one message, in stored order. When earlier parts load, the content that the owner reads MUST stay in place. Steps that the owner opened MUST stay open. While earlier parts are not loaded, the transcript MUST show that the reply has an earlier part. A partial step count MUST NOT be shown as the full count.

#### Scenario: The owner scrolls up inside a long reply

- **WHEN** the owner scrolls to the start of the loaded part of a reply
- **THEN** the web loads its earlier parts, and then the older messages
- **AND** the line that the owner reads does not move

#### Scenario: An open step stays open

- **WHEN** the owner opened a step, and then earlier parts of the same reply load
- **THEN** that step is still open

#### Scenario: A partial group does not claim a total

- **WHEN** a group of steps begins before the loaded part
- **THEN** its heading does not give the loaded count as the total

### Requirement: A finished live reply keeps its visible parts

When a stored reply replaces a live reply in the transcript, each part that the owner could see MUST stay in the transcript. If the stored reply arrives as a fragment, the web MUST load its other fragments before the replacement. If that load fails, the live reply MUST stay. An open step MUST continue to show its content.

#### Scenario: A long Run ends while the owner watches

- **WHEN** a live reply with 500 parts completes, and the history returns only its newest fragment
- **THEN** the transcript still shows all 500 parts

#### Scenario: An open step survives the end of the Run

- **WHEN** the owner has a step open when its Run completes
- **THEN** the step stays open, and its content stays visible

### Requirement: Turn actions use the whole reply

Each assistant message in the owner history MUST have a summary of all its stored tool calls. The summary MUST tell whether a settled call exists. It MUST name each tool with a call that the Regenerate confirmation counts as non-read-only. The web MUST use this summary for Continue and for the Regenerate confirmation. A fragment MUST have the summary of the whole message.

#### Scenario: Regenerate names a call that is not loaded

- **WHEN** a long reply starts with an `edit` call that is not in the loaded fragment, and the owner selects Regenerate
- **THEN** the confirmation names `edit` before any request

#### Scenario: Continue is offered for a fragment without calls

- **WHEN** a failed reply has settled calls, and its loaded fragment has only text
- **THEN** the transcript offers Continue

### Requirement: Copy and export use the whole text

Copy on a message MUST copy the text of the whole message. If a part is not loaded, the web MUST load it first. An export MUST contain the visible text and reasoning of every message in the Chat. If a read fails, Copy and export MUST report the failure. They MUST NOT give a partial result.

#### Scenario: Copy a partly loaded reply

- **WHEN** the owner copies a reply whose earlier text is not loaded
- **THEN** the clipboard has the text of the whole reply

#### Scenario: A copy fails

- **WHEN** the earlier text cannot load
- **THEN** the clipboard does not change, and the owner sees the failure

#### Scenario: Export a long Chat

- **WHEN** the owner exports a Chat whose history has 30 pages
- **THEN** the file has the text of all 30 pages
