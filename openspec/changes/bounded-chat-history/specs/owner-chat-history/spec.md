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

An input preview MUST keep the shape of the input. It MUST cut each string to 200 characters and each array to 8 items. An output preview MUST keep only top-level strings, numbers, booleans, and nulls. It MUST cut each string to 200 characters. An error preview MUST be the first 200 characters. The previews of one label together MUST be at most 4 KiB. If they exceed it, the label MUST first omit the input preview, and then the strings of the output preview.

#### Scenario: A closed edit step still names its file

- **WHEN** an `edit` call stores a path and 20 KB of replacement text
- **THEN** the closed step shows the path

#### Scenario: A failed command still shows as failed

- **WHEN** a large `bash` result has `exitCode: 1`
- **THEN** the closed step and its group show the failure before the body loads

#### Scenario: A label has a limit

- **WHEN** a failed `bash` call has 6 KiB of short environment values
- **THEN** its label has no input preview
- **AND** the closed step still shows the failure from `exitCode`

### Requirement: The owner reads one tool body on demand

`GET /api/v1/chats/:chatId/messages/:messageId/tool-calls/:toolCallId` MUST return the full input, output, and error text of one stored tool part. It MUST NOT return retained bytes, provider metadata, or SDK refusal fields. An unknown Chat, message, or tool call MUST give one closed not-found response. A reply that is still running MUST give the same response.

#### Scenario: The full body is returned

- **WHEN** the owner reads the body of a call with a deferred body
- **THEN** the response has the stored input and output in full

#### Scenario: Server-only fields stay on the server

- **WHEN** the owner reads the body of a `read` call that stores retained bytes and provider metadata
- **THEN** the response contains neither

#### Scenario: A replaced reply has no old call

- **WHEN** a Regenerate replaced the reply, and the owner reads a tool call of the old reply
- **THEN** the response is not found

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

The owner history MUST omit the model-facing text of each context item. It MUST keep the producer, the form, and the payload. `GET /api/v1/chats/:chatId/messages/:messageId/context-items` MUST return the context items of one message in stored order, with their exact text. It MUST have the owner scope and the not-found response of the tool body read. The stored part and the model input MUST NOT change.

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

### Requirement: A finished live reply keeps its open steps

When a stored reply replaces a live reply in the transcript, each open step MUST stay open. Its content MUST stay visible, without a loading state.

#### Scenario: A step is open when the Run ends

- **WHEN** the owner has a step with a large output open, and its Run completes
- **THEN** the step stays open and continues to show the full output

### Requirement: A history page is bounded by bytes

The page budget MUST be 256 KiB of message parts, in the form that the history returns. The server MUST take whole messages from newest to oldest while the page holds less than the budget. The message that reaches the budget MUST be the last one. The `limit` query MUST remain an upper limit on the number of messages. A page MUST have at least one message when one is available.

#### Scenario: Heavy messages end a page early

- **WHEN** the owner requests 40 messages, and the newest 12 reach the budget
- **THEN** the page has exactly those 12 messages

#### Scenario: A light Chat fits one page

- **WHEN** a Chat has 20 short messages, and the owner requests 40
- **THEN** the page has all 20 messages

#### Scenario: One message is larger than the budget

- **WHEN** the newest message alone is larger than the budget
- **THEN** the page has that whole message and no other message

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

The web MUST load older messages when the owner scrolls near the start of the loaded messages. If the loaded messages do not fill the visible transcript, the web MUST load older messages without a scroll. It MUST stop when they fill the transcript or when no older message exists.

#### Scenario: One folded reply is on the page

- **WHEN** the first page has one reply that shows as a few lines, and older messages exist
- **THEN** the web loads older messages until the transcript can scroll

### Requirement: Turn actions do not need the user message

The latest Run in the history response MUST also have the sequence of its message. The web MUST match the latest turn by the message that its reply answers, also when that message is not loaded. Turn actions, a follow-up request, and the hidden old reply MUST obey the same rules as when that message is loaded.

#### Scenario: The page holds only the reply

- **WHEN** the newest reply fills the first page, and the owner selects Regenerate
- **THEN** the follow-up Run starts for the correct user message

#### Scenario: An older reply alone has no actions

- **WHEN** a message link opens a page that holds only a reply of an older turn
- **THEN** that reply shows no turn actions

#### Scenario: A compacted turn alone has no actions

- **WHEN** the page holds only the reply of a turn that a checkpoint absorbed
- **THEN** that reply shows no turn actions

#### Scenario: The old reply stays hidden

- **WHEN** the owner reloads during a queued Regenerate, and the page holds only the old reply
- **THEN** the transcript does not show the old reply beside the new one

### Requirement: An export has the whole Chat

An export MUST have the visible text and reasoning of every message in the Chat. If a page read fails, the export MUST report the failure and MUST NOT save a file.

#### Scenario: Export a long Chat

- **WHEN** the owner exports a Chat whose history has 30 pages
- **THEN** the file has the text of all 30 pages

#### Scenario: A page read fails

- **WHEN** one page of the export cannot load
- **THEN** the owner sees the failure, and no file is saved
