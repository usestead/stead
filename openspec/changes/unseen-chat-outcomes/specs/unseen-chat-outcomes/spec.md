## Purpose

Which Chats hold a finished Run that the owner has not seen: the stored seen marker, the outcome that
Stead computes from it, and the marks, view, and shortcut that show it on each device.

## ADDED Requirements

### Requirement: The Chat list item names the unseen outcome

Each item of the Chat list MUST hold `unseenRun`. When the latest turn Run of the Chat ended and the
owner has not seen it, `unseenRun` MUST hold the Run id and an outcome. The outcome MUST be
`completed` for a `completed` Run, and `failed` for a `failed` or `expired` Run. In all other cases
`unseenRun` MUST be `null`.

#### Scenario: A reply arrives while the owner is away

- **WHEN** the latest turn Run of a Chat ends `completed` and no page shows it
- **THEN** the Chat list item holds the id of that Run and the outcome `completed`

#### Scenario: A Run expires while the owner is away

- **WHEN** the latest turn Run of a Chat ends `expired` and no page shows it
- **THEN** the Chat list item holds the outcome `failed`

#### Scenario: A cancelled Run leaves no mark

- **WHEN** the latest turn Run of a Chat ends `cancelled`
- **THEN** `unseenRun` is `null`

#### Scenario: A new Run replaces an unseen outcome

- **WHEN** a Chat has an unseen `failed` Run and a new turn Run starts
- **THEN** `unseenRun` is `null` while the new Run is live

#### Scenario: A compaction Run is not an outcome

- **WHEN** a compaction Run ends after a turn Run that the owner has not seen
- **THEN** `unseenRun` names the turn Run

### Requirement: The owner moves the seen marker to a named Run

`PUT /api/v1/chats/:id/seen` MUST take the id of the Run that the client displayed. When that Run is
the latest turn Run of the Chat and it ended, the API MUST store it as the seen marker of the owner.
The API MUST answer 204, also when the marker does not change.

#### Scenario: The owner sees a reply

- **WHEN** `unseenRun` names Run R and the owner sends the request with R
- **THEN** the API answers 204, and the next Chat list read holds `unseenRun` `null`

#### Scenario: A late request does not clear a newer outcome

- **WHEN** Run R1 and then Run R2 end, and the owner sends the request with R1
- **THEN** the API answers 204, and `unseenRun` still names R2

#### Scenario: A live Run is not seen in advance

- **WHEN** the owner sends the request with a Run that is `running_model`, and that Run then ends `failed`
- **THEN** `unseenRun` names that Run with the outcome `failed`

#### Scenario: A repeated request changes nothing

- **WHEN** the owner sends the same request two times
- **THEN** the API answers 204 each time, and only the first request sends a live Chat record

#### Scenario: A malformed Run id

- **WHEN** the owner sends the request with a `runId` that is not a UUID
- **THEN** the API answers 400, and the marker does not change

### Requirement: A visit does not change the order of the Chat list

A move of the seen marker MUST NOT change `updatedAt` of the Chat.

#### Scenario: The owner opens an old Chat

- **WHEN** the owner sends the request for a Chat that is not the newest
- **THEN** the Chat keeps its `updatedAt` and its position in the list

### Requirement: The seen marker follows the owner scope of its Chat

The seen marker MUST be readable and writable only by its user. The API MUST answer 404 for a Chat of
another owner, and for a Run that does not belong to the named Chat. Without a user identity, the
datastore MUST return no seen marker.

#### Scenario: Another owner names the Chat

- **WHEN** user B sends the request for a Chat and a Run of user A
- **THEN** the API answers 404, and `unseenRun` of user A does not change

#### Scenario: A Run of another Chat

- **WHEN** the owner sends the request for Chat C1 with a Run of Chat C2
- **THEN** the API answers 404, and no marker changes

#### Scenario: The datastore refuses a foreign marker

- **WHEN** a transaction with the identity of user B reads or writes a marker of user A
- **THEN** it reads no row, and the write fails or changes no row

#### Scenario: No identity

- **WHEN** a transaction with no user identity reads the markers
- **THEN** it reads no row

### Requirement: Each open device receives a change of the unseen outcome

When a Run starts or ends, or the seen marker moves, Stead MUST send the live Chat record to each connected
device of the owner. That record MUST hold the new `unseenRun`.

#### Scenario: A Run ends

- **WHEN** two devices are connected and a turn Run ends `failed`
- **THEN** each device receives the Chat record with the outcome `failed`

#### Scenario: The owner sees the outcome on the phone

- **WHEN** the phone sends the request and the desktop is connected
- **THEN** the desktop receives the Chat record with `unseenRun` `null`

#### Scenario: A job notice starts a Run

- **WHEN** a Chat has an unseen outcome and a job notice starts a Run in it
- **THEN** each device receives the Chat record with `unseenRun` `null`

#### Scenario: Another owner receives nothing

- **WHEN** a Run of user A ends and user B is connected
- **THEN** user B receives no Chat record of user A

### Requirement: The seen position records how far the owner has seen a Chat

Stead MUST store for each user and Chat a seen position: the sequence of a message, before which each message was seen, and the number of parts that were seen from that message on. `PUT /api/v1/chats/:id/seen-position` MUST take both values, also while a Run is live and when the Chat has no unseen outcome. The number MUST count only text,
reasoning, and tool calls. A request MUST only move the position forward. When Continue keeps fewer parts of a reply than the owner saw, Stead MUST lower the position to the end of the kept parts. A move of the position MUST NOT change
`updatedAt` of the Chat. The position MUST follow the owner scope of its Chat, as the seen marker does.

#### Scenario: The owner leaves during a Run

- **WHEN** the owner saw 5 parts of a live reply, leaves, and the Run then ends with 12 parts
- **THEN** the position names the same 5 parts in the stored reply

#### Scenario: Continue adds to a reply that was seen

- **WHEN** the owner saw all 12 parts of a failed reply, starts Continue, leaves, and Continue adds 4 parts
- **THEN** the position names the 12 parts, and the **New** line stands before the thirteenth

#### Scenario: Continue drops parts that were seen

- **WHEN** the owner saw all 12 parts of a failed reply, and Continue keeps 9 of them and adds 4
- **THEN** the **New** line stands before the first of the 4 new parts

#### Scenario: A report during a live Run

- **WHEN** a Run is live, `unseenRun` is `null`, and the client reports 5 parts
- **THEN** the API stores the position, and the seen marker does not change

#### Scenario: Stead added a notice to the stored reply

- **WHEN** the stored reply holds a context item between two tool calls that the live reply did not hold
- **THEN** the position names the same tool call in both

#### Scenario: A late request of another device

- **WHEN** the phone moved the position to part 5 of message 9, and the desktop then sends part 2 of message 9
- **THEN** the position stays at part 5

#### Scenario: A position after the end of the Chat

- **WHEN** the owner sends a sequence that the Chat does not hold, or a negative number of parts
- **THEN** the API answers 400, and the position does not change

#### Scenario: Another owner sends a position

- **WHEN** user B sends a position for a Chat of user A
- **THEN** the API answers 404, and the position of user A does not change

### Requirement: The transcript separates new content from seen content

When a Chat opens with content after the seen position, the web client MUST show a **New** line before the
first new part. The line MUST be able to stand between two parts of one reply. It MUST stay in its place
until the owner leaves the Chat or the page loses attention. A message of the owner MUST NOT count as new.
The Chat MUST open at its end. While the line is above the view, a button MUST go to it.

#### Scenario: A reply went on while the owner was away

- **WHEN** the owner left during a tool call, and opens the Chat after 6 more parts
- **THEN** the Chat opens at its end, and the line stands before the first of the 6 parts

#### Scenario: The owner goes to the line

- **WHEN** the line is above the view and the owner presses the button
- **THEN** the transcript scrolls to the line, and the button goes away

#### Scenario: The line is older than the loaded window

- **WHEN** the loaded messages do not hold the line and the owner presses the button
- **THEN** the client loads the older messages, and then goes to the line

#### Scenario: New content arrives while the owner reads

- **WHEN** a live reply adds parts while the page has attention
- **THEN** no line appears, and an existing line does not move

#### Scenario: Nothing is new

- **WHEN** the owner opens a Chat that they saw to its end
- **THEN** no line and no button to it are shown

### Requirement: The client moves the seen position to what it showed

The web client MUST move the seen position to the end of the Chat only while the page is visible and
focused and the end of the transcript is on the screen.

#### Scenario: The owner follows a live reply

- **WHEN** the owner watches a live reply at its end, and then goes to another application
- **THEN** the position names the last part that was shown before the page lost focus

#### Scenario: The owner reads further up

- **WHEN** a live reply adds parts while the owner has scrolled up
- **THEN** the position does not move until the end is on the screen

### Requirement: Existing Chats start as seen

When an installation upgrades, each Run that exists at that time MUST count as seen.

#### Scenario: The first start after the upgrade

- **WHEN** an installation with finished Runs upgrades
- **THEN** each Chat list item holds `unseenRun` `null`, and no existing Chat opens with a **New** line

### Requirement: The sidebar marks come from the Chat record

The `failed` and `unread` states of a sidebar row MUST come from `unseenRun`. The outcome `failed`
MUST show `failed`, and `completed` MUST show `unread`. A row of the Pinned section MUST follow the
same rule.

#### Scenario: A reload keeps the mark

- **WHEN** a Chat shows `unread` and the owner reloads the page
- **THEN** the row still shows `unread`

#### Scenario: Two devices agree

- **WHEN** a Chat shows `failed` on the desktop
- **THEN** the phone shows `failed` for the same Chat

### Requirement: The client moves the marker only for a Run that it shows

The web client MUST send the request only while the document is visible and has focus, and only for an
ended Run that the page shows. The client MUST NOT send it when the Chat record shows no unseen
outcome. After a failed request, the client MUST NOT repeat it until the page gains focus or
visibility again, or another Run ends.

#### Scenario: A reply that the owner watches

- **WHEN** a Run ends while its Chat is open in a focused page
- **THEN** the client sends the request, and no other device keeps the `unread` mark

#### Scenario: A reply in a page without focus

- **WHEN** a Run ends while its Chat is open in a hidden tab or in a window without focus
- **THEN** the client sends no request until the page is visible and has focus

#### Scenario: A compaction follows the reply

- **WHEN** a queued `/compact` starts a compaction Run at the end of turn Run R, and the page shows the reply of R
- **THEN** the client sends the request with R

#### Scenario: A message address does not clear a newer outcome

- **WHEN** the owner opens a Chat at the address of an old message, and the loaded messages hold no reply of the ended Run
- **THEN** the client sends no request

#### Scenario: A Chat with nothing unseen

- **WHEN** the owner opens a Chat whose record holds `unseenRun` `null`
- **THEN** the client sends no request

#### Scenario: A failed request does not loop

- **WHEN** the API answers 500 to the request
- **THEN** the client sends no second request while the page keeps focus and no other Run ends

### Requirement: The row of the open Chat shows no outcome mark

The sidebar row of the open Chat MUST NOT show `failed` or `unread`. When the owner opens another
Chat, the row MUST follow `unseenRun` again.

#### Scenario: The owner leaves a Chat with an unseen outcome

- **WHEN** the owner opens a Chat at the address of an old message and then opens another Chat
- **THEN** the row of the first Chat shows the mark of its unseen outcome

### Requirement: The Chat list has an Unseen view

The view menu of the Chat list MUST offer "Unseen". That view MUST list only the Chats with an unseen
outcome that are not archived, and the open Chat. When no Chat has an unseen outcome, the view MUST
say so.

#### Scenario: The view narrows both sections

- **WHEN** one pinned Chat and one other Chat have an unseen outcome and the owner selects "Unseen"
- **THEN** the list shows those two Chats and hides the rest

#### Scenario: An archived pin stays out

- **WHEN** a pinned Chat is archived and has an unseen outcome
- **THEN** the "Unseen" view and the shortcut do not include it

#### Scenario: The open Chat stays in the view

- **WHEN** the owner opens a Chat from the "Unseen" view
- **THEN** its row stays in the list while the Chat is open

### Requirement: The owner can go to the next unseen Chat

A keyboard shortcut that the owner can change and an entry in the command palette MUST open the next
Chat with an unseen outcome. The order MUST be the order of the sidebar, from the open Chat, and it
MUST continue at the top after the last row. When no other Chat has an unseen outcome, the client
MUST say so and MUST stay on the page.

#### Scenario: Repeated use visits each unseen Chat

- **WHEN** three Chats have an unseen outcome and the owner uses the shortcut three times
- **THEN** the client opens each of the three Chats one time

#### Scenario: Nothing is unseen

- **WHEN** no Chat has an unseen outcome and the owner uses the shortcut
- **THEN** the client shows a message and does not navigate
