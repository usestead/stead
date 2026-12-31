# owner-chat-history

## Purpose

The owner reads a Chat in bounded pages. The cost of an open Chat follows what
the owner sees first, not all that the Chat stores.

## Requirements

### Requirement: A large tool call arrives as a label

In the owner history, a settled tool part is large when its input, output, and error text together are more than 1 KiB. A large tool part MUST carry `bodyDeferred: true` and previews in place of these three fields. All its other fields that the history returns MUST stay unchanged. A small tool part MUST carry its full body and no `bodyDeferred` field.

#### Scenario: A large output is not in the page

- **WHEN** the owner reads a Chat with a `bash` call that has 30 KB of output
- **THEN** its tool part has `bodyDeferred: true`, its state, its intent, and its classification
- **AND** the page does not contain the full output

#### Scenario: A small call is complete

- **WHEN** the owner reads a Chat with a `read` call that has 300 bytes of input and output together
- **THEN** its tool part has the full input and output, and no `bodyDeferred` field

### Requirement: A preview keeps what a closed tool row shows

An input preview MUST keep the shape of the input. It MUST cut each string to 200 characters and each array to 8 items. An output preview MUST keep only an output that is a string, or the top-level strings, numbers, booleans, and nulls of an object. It MUST cut each string to 200 characters. An error preview MUST be the first 200 characters.

#### Scenario: A closed edit row still names its file

- **WHEN** an `edit` call stores a path and 20 KB of replacement text
- **THEN** the closed row shows the path

#### Scenario: A failed command still shows as failed

- **WHEN** a large `bash` result has `exitCode: 1`
- **THEN** the closed row and its group show the failure before the body loads

### Requirement: The previews of a label have a limit

The previews of one label together MUST be at most 4 KiB. If they exceed it, the label MUST omit content until they fit. It MUST omit first the nested values of the input, and then the strings of the output. It MUST then omit the input preview, and last the output preview.

#### Scenario: A label has a limit

- **WHEN** a failed `bash` call has 6 KiB of short environment values
- **THEN** its label has the command and no environment values
- **AND** the closed row shows the command, and the failure from `exitCode`

### Requirement: The owner reads one tool body on demand

`GET /api/v1/chats/:chatId/messages/:messageId/tool-calls/:toolCallId` MUST return the full input, output, and error text of one stored tool part. It MUST NOT return retained bytes, provider metadata, or SDK refusal fields. An unknown Chat, message, or tool call MUST give one closed not-found response. The request MUST name the Run that the history gives for the reply, or no Run if the history gives none. If the stored reply names another Run, or is still running, the response MUST be the same.

#### Scenario: The full body is returned

- **WHEN** the owner reads the body of a call with a deferred body
- **THEN** the response has the stored input and output in full

#### Scenario: Server-only fields stay on the server

- **WHEN** the owner reads the body of a `read` call that stores retained bytes and provider metadata
- **THEN** the response contains neither

#### Scenario: A replaced reply has no old call

- **WHEN** a Regenerate replaced the reply, and the owner reads a tool call of the old reply
- **THEN** the response is not found

#### Scenario: A new call has the id of an old call

- **WHEN** a Regenerate wrote a new call with the same `toolCallId`, and a client asks for the old one
- **THEN** the response is not found, and the old row does not show the new body

#### Scenario: An old reply names no Run

- **WHEN** the history gives no Run for a reply, and the owner reads one of its bodies without a Run
- **THEN** the response has the full body

#### Scenario: A running reply gives no body

- **WHEN** a Continue Run writes to a reply, and the owner reads a tool call that the reply kept
- **THEN** the response is not found until the Run ends

#### Scenario: A thumbnail is in the body

- **WHEN** the owner reads the body of a `read` call that stores an image thumbnail
- **THEN** the response has the thumbnail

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

### Requirement: The owner reads the text of context items on demand

The owner history MUST omit the model-facing text of each context item. It MUST keep all other fields of the item. `GET /api/v1/chats/:chatId/messages/:messageId/context-items` MUST return the context items of one message in stored order, with their exact text. It MUST have the owner scope and the not-found response of the tool body read. The stored part and the model input MUST NOT change.

#### Scenario: An instructions item is light

- **WHEN** a message stores an instructions item with 100 KB of text
- **THEN** the history returns its files and its form without that text
- **AND** the transcript shows the same chip as before

#### Scenario: The owner inspects the exact text

- **WHEN** the owner reads the context items of a message with a Project item and a recency digest item
- **THEN** each item has the exact text that Stead sent to the model

#### Scenario: Another owner asks for context items

- **WHEN** user B requests the context items of a message of user A
- **THEN** the response is the same not-found response as for random ids

#### Scenario: A checkpoint keeps its summary

- **WHEN** the owner reads a compacted Chat
- **THEN** the checkpoint message has its summary in its own field

### Requirement: An opened tool row loads its body

When the owner opens a tool row with a deferred body, the web MUST load that body. While it loads, the row MUST show a loading state that is different from a running call. If the load fails, the row MUST show an error and a retry control. A closed row MUST NOT cause a body read.

#### Scenario: The owner opens a tool row

- **WHEN** the owner opens a tool row with a deferred body
- **THEN** the row shows a loading state, and then the full result

#### Scenario: A body read fails

- **WHEN** the body read fails
- **THEN** the row shows an error and a retry control
- **AND** the preview is not shown as the full result

#### Scenario: A long Chat opens without body reads

- **WHEN** the owner opens a Chat in which all tool rows are closed
- **THEN** the web sends no tool body request

### Requirement: The end of a Run does not hide an open body

When a stored reply replaces a live reply in the transcript, an open tool row MUST continue to show its full body. It MUST NOT change to the preview or to a loading state.

#### Scenario: A tool row is open when the Run ends

- **WHEN** the owner has a tool row with a large output open, and its Run completes
- **THEN** the row continues to show the full output, and the web sends no body request for it

### Requirement: A history page is bounded by bytes

The page budget MUST be 256 KiB of message parts, in the form that the history returns. The server MUST take whole messages from newest to oldest while the page holds less than the budget. It MUST stop at the message that reaches the budget. The `limit` query MUST remain an upper limit on the number of messages. A page MUST have at least one message when one is available.

#### Scenario: Heavy messages end a page early

- **WHEN** the owner requests 40 messages, and the newest 12 reach the budget
- **THEN** the page has exactly those 12 messages

#### Scenario: A light Chat fits one page

- **WHEN** a Chat has 20 short messages, and the owner requests 40
- **THEN** the page has all 20 messages

#### Scenario: One message is larger than the budget

- **WHEN** the newest message alone is larger than the budget
- **THEN** the page has that whole message, also when it is larger than the budget

### Requirement: The history states whether older messages exist

Each owner history page MUST have `hasOlder`. It MUST be `true` exactly when the owner can read a message that is older than the page. A client MUST NOT infer the start of a Chat from the number of messages in a page.

#### Scenario: A short page is not the start of the Chat

- **WHEN** a page has fewer messages than `limit` because of its budget
- **THEN** `hasOlder` is `true`, and the web can load older messages

#### Scenario: Pages join without a gap or a duplicate

- **WHEN** a client uses the oldest sequence of each page as the next `beforeSeq` until `hasOlder` is `false`
- **THEN** it receives each message exactly one time, in order

#### Scenario: A full page can be the last page

- **WHEN** a Chat has exactly 40 messages, and one page returns all of them
- **THEN** `hasOlder` is `false`

### Requirement: A page that fits the screen can load older messages

The web MUST load older messages when the owner scrolls near the start of the loaded messages. If the loaded messages do not fill the visible transcript and no reply streams, the web MUST load older messages without a scroll. It MUST stop when they fill the transcript, when no older message exists, or when a load fails. A linked message MUST stay in view while older messages load.

#### Scenario: One folded reply is on the page

- **WHEN** the first page has one turn that shows as a few lines, and older messages exist
- **THEN** the web loads older messages until the transcript can scroll

#### Scenario: A Run streams on a short page

- **WHEN** the owner reloads during a Run, and the page does not fill the transcript
- **THEN** the web starts no automatic load until the reply ends

#### Scenario: An automatic load fails

- **WHEN** an automatic load of older messages fails
- **THEN** the web does not repeat it without an action of the owner

#### Scenario: A message link opens a short page

- **WHEN** a message link opens a page that does not fill the transcript, and older messages load
- **THEN** the linked message stays in view

### Requirement: A page does not separate a reply from its message

When a reply reaches the budget and the page has fewer than `limit` messages, the page MUST also have the message that the reply answers. A page MUST NOT have more than `limit` messages.

#### Scenario: The newest reply fills the page

- **WHEN** the owner requests 40 messages, and the newest reply is larger than the budget
- **THEN** the page has that reply and the message that it answers
- **AND** the transcript shows the turn actions of the latest turn

#### Scenario: Regenerate works on a page of one turn

- **WHEN** the first page has only the latest turn, and the owner selects Regenerate
- **THEN** the follow-up Run starts for the message of that turn

#### Scenario: The limit has priority

- **WHEN** the owner requests one message, and the newest reply is larger than the budget
- **THEN** the page has only that reply, and `hasOlder` is `true`

#### Scenario: A steered reply keeps its own message

- **WHEN** a steer started the segment that wrote the newest reply, and that reply fills a page of at most 40 messages
- **THEN** the page has the delivered message of the steer and the reply

### Requirement: An export has the whole Chat

An export MUST have the visible text and reasoning of every message in the Chat. If a page read fails, the export MUST report the failure and MUST NOT save a file.

#### Scenario: Export a long Chat

- **WHEN** the owner exports a Chat whose history has 30 pages
- **THEN** the file has the text of all 30 pages

#### Scenario: A page read fails

- **WHEN** one page of the export cannot load
- **THEN** the owner sees the failure, and no file is saved
