## MODIFIED Requirements

### Requirement: A pending item records a producer and a sender

Each pending item MUST record its producer kind, sender reference, mode, parts, and attachments. It MUST record the model selector and effort of the send, or none, as `model-roles` specifies. It MUST record its state and order. The item MUST record the permission mode of the send if a send exists. Its state MUST be `pending`, `delivered`, or `withdrawn`.

This capability MUST accept `owner`, `job`, `monitor`, and `chat` as producer kinds. An `owner` item MUST have an empty sender reference. A `job` item MUST have mode `notice`, no parts, and the job of `background-jobs` as its sender reference. A `job` item MUST record the model selector, effort, permission mode, and origin of the Run that started the job. A `monitor` item MUST have mode `notice`, no parts, and the monitor ID as its sender reference. A `monitor` item MUST NOT supply Run settings. `resource-monitoring` specifies how to select the permission mode when a monitor starts a Run.

A `chat` item MUST have mode `chat`, no parts, and the sender Chat of `chat-messaging` as its sender reference. No other producer kind can have mode `chat`. A `chat` item MUST record the kind of its Chat-to-Chat message, and the body if the message has one. It MUST record the source Run, the permission mode of that Run, and its write chain. A `chat` item MUST NOT supply a model selector or an effort. The rules of this capability for a `notice` item MUST NOT apply to a `chat` item. `chat-messaging` specifies its delivery.

#### Scenario: An owner item names its producer

- **WHEN** the owner sends a queue item during a Run
- **THEN** the stored item has producer kind `owner` and no sender reference

#### Scenario: A job item names its job

- **WHEN** a job that a Run on selector `A` started settles
- **THEN** the stored item has producer kind `job`, mode `notice`, and the job as its sender reference
- **AND** the item records selector `A`

#### Scenario: A monitor item names its monitor

- **WHEN** Stead stores a monitor notice for the Chat
- **THEN** the stored item has producer kind `monitor`, mode `notice`, and the monitor as its sender reference

#### Scenario: A chat item names its sender Chat

- **WHEN** a `default` Run of Chat A writes to Chat B while a Run of Chat B is live
- **THEN** the stored item of Chat B has producer kind `chat`, mode `chat`, and Chat A as its sender reference
- **AND** the item records the permission mode `default` and no model selector

### Requirement: The queue pauses after a Run that does not complete

A Run can end `failed`, `cancelled`, or `expired`. Its pending `steer` and `interrupt` items MUST then become `queue` items before the other queue items, in their order. The queue of the Chat MUST then be paused. The queue MUST also be paused when a Run completes while `owner` items are pending and none of them starts a Run. A paused queue MUST stay paused until the owner acts. While the queue is paused, a pending `owner` item MUST NOT start a Run. This rule MUST apply also when a Run of the Chat completes. The owner acts when they send a message, start a follow-up Run, send `/compact`, or change an item to `steer` or `interrupt`. `GET /api/v1/chats/:chatId/deliveries` MUST report if the queue is paused. `chat-messaging` specifies when a pending `chat` item starts a Run.

#### Scenario: A failed Run pauses the queue

- **WHEN** a Run fails while one steer and two queue items are pending
- **THEN** three queue items are pending, with the former steer first
- **AND** no owner item starts a Run until the owner acts

#### Scenario: A compact on a paused queue

- **WHEN** the queue is paused with two queue items, and the owner sends `/compact` to the idle Chat
- **THEN** a compaction Run starts, and the two items stay pending until it completes

#### Scenario: A completed Run does not start a paused item

- **WHEN** the queue is paused with one owner queue item, and a Run that a host message started completes
- **THEN** the owner queue item stays pending, and the queue stays paused

#### Scenario: The deliveries list reports the pause

- **WHEN** the owner sends `GET` for the deliveries of a Chat whose queue is paused
- **THEN** the result reports that the queue is paused

#### Scenario: A job notice still starts a Run on a paused queue

- **WHEN** the queue is paused, the latest Run of the Chat is `completed`, and a job of the Chat succeeds
- **THEN** the job notice starts a Run as `background-jobs` specifies, and the owner queue item stays pending

### Requirement: A delivered message is a Run event

Each delivery MUST append one `run.delivered` event. The event MUST name the delivered message, its
items, and a `cause`. A compaction at the final answer with only command items stores no message and
is not a delivery. It appends no `run.delivered` event, and the Run completes. The cause is
`failover` when a model switch of `model-roles` delivers the message. Otherwise the cause is
`interrupt` when an interrupt stopped the step or an interrupt item is delivered. Otherwise it is
`steer` when a message item is delivered, and `notice` when a `notice` item is delivered. Otherwise it is
`chat` when a `chat` item is delivered, and `compaction` in the last case. A boundary that compacted MUST also name its checkpoint. The Run
stream MUST end its current segment at that event and name the delivered message.

#### Scenario: A live client sees the delivery

- **WHEN** a client watches the stream of a Run that delivers a steer
- **THEN** the stream ends the current segment and names the delivered message
- **AND** a resume then streams the next segment

#### Scenario: A delivery of one notice names its cause

- **WHEN** a Run delivers one `notice` item and no owner item at a step boundary
- **THEN** the `run.delivered` event names the host message and the cause `notice`

#### Scenario: A compaction names its cause

- **WHEN** a Run compacts at a step boundary and continues with a host message
- **THEN** the `run.delivered` event has the cause `compaction`, and names that host message and the checkpoint

#### Scenario: An interrupt compaction keeps its cause

- **WHEN** the owner sends `/compact` as an interrupt during a tool call
- **THEN** the `run.delivered` event has the cause `interrupt` and names the checkpoint
- **AND** the closed reply records usage status `aborted` with `interrupted: true`

#### Scenario: A model switch names its cause

- **WHEN** a Run switches from `codex` to `sonnet`, and a steer is pending at that boundary
- **THEN** the `run.delivered` event has the cause `failover` and names the host message of the switch

#### Scenario: A delivery of one chat item names its cause

- **WHEN** a Run takes one `chat` item and no other item at a step boundary
- **THEN** the `run.delivered` event names the host message and the cause `chat`

### Requirement: Queue items start one Run each after a completed Run

The transaction that completes a Run MUST take the first pending `queue` item of the Chat, unless
the queue is paused. It MUST
store a message item as a user message and create a Run for it with the settings of the item. A
command item MUST start a compaction Run with its settings and focus, and MUST store no message. A Run that
does not complete MUST NOT start a queue item. A follow-up Run or a compaction Run that completes also starts one.

#### Scenario: Three queue items run in order

- **WHEN** three queue items are pending and the Run completes
- **THEN** the first item starts a Run with its own model, effort, and permission mode
- **AND** the second item starts a Run only after that Run completes

#### Scenario: A queue item that a send cannot use stays pending

- **WHEN** the model of the first queue item left the catalog before the Run completes
- **THEN** the item stays `pending`, no Run starts, and the queue is paused

#### Scenario: A queued compact starts a compaction Run

- **WHEN** a `/compact keep the plan` item is the first queue item and the Run completes
- **THEN** a compaction Run with the focus `keep the plan` and the settings of the item starts
- **AND** the Chat gets no user message for the item

#### Scenario: A completed compaction Run promotes the next item

- **WHEN** a compaction Run completes and a queue item is pending
- **THEN** that item starts a Run

#### Scenario: A Run completes on a paused queue

- **WHEN** a Run that a host message started completes while the queue is paused with one queue item
- **THEN** that item stays `pending`, and no Run starts for it

### Requirement: A pending item at the final answer continues the Run

When the model gives a final answer, the transaction that would complete the Run MUST first look
for pending `steer` and `interrupt` items. A command item MUST first compact the Run. It MUST also look for
eligible pending `chat` items of `chat-messaging`. If it finds
one or more message, `notice`, or eligible `chat` items, the Run MUST NOT complete. It MUST deliver them and send a
further model request. With only command items, the Run MUST complete after the compaction. If that compaction fails, the Run still completes and records the failure on the reply. A Run with no tools follows the same rule.

#### Scenario: A steer during the final answer

- **WHEN** the owner sends a steer while the model writes its final answer
- **THEN** the Run stays non-terminal after that answer
- **AND** its next model request carries the steer

#### Scenario: A steer after completion starts a Run

- **WHEN** the transaction that completes the Run commits before the steer is admitted, and no queue item is pending
- **THEN** the send finds no live Run and starts a new Run for the message

#### Scenario: A compact at the final answer

- **WHEN** the owner sends `/compact` as a steer while the model writes its final answer
- **THEN** a checkpoint absorbs that answer, and the Run completes with no further model request

#### Scenario: An eligible chat item during the final answer

- **WHEN** an eligible `chat` item becomes pending while the model writes its final answer
- **THEN** the Run stays non-terminal after that answer
- **AND** its next model request carries the Chat-to-Chat message

### Requirement: A steer and a notice signal the worker

Admission of a `steer` item or a job notice MUST signal the worker that executes the Run, also in another process. Admission of an eligible `chat` item of `chat-messaging` MUST signal that worker in the same way. The worker MUST make each open call of a tool that yields return early. A monitor notice MUST NOT cause an open call to return early. The stored item MUST stay the source of truth. If the signal does not arrive, the Run MUST find the item at its next step boundary at the latest.

#### Scenario: A steer reaches a dedicated worker

- **WHEN** the API and worker run in different processes and the owner steers during a host `bash` call
- **THEN** the call returns `backgrounded` before its foreground bound

#### Scenario: A lost signal delays the steer

- **WHEN** the signal for a steer does not reach the worker during a host `bash` call
- **THEN** the call returns at its foreground bound and the Run gets the steer at that boundary

#### Scenario: Monitor progress does not promote a foreground tool call

- **WHEN** an eligible monitor batch arrives during a foreground `bash` call in the same Chat
- **THEN** the notice does not cause the foreground call to return early
- **AND** the Run can receive the notice at its next safe boundary

#### Scenario: An eligible chat item reaches the worker

- **WHEN** an eligible `chat` item becomes pending during a host `bash` call of the live Run
- **THEN** the call returns `backgrounded` before its foreground bound

### Requirement: The transcript shows delivered messages and interrupts

The web MUST show a delivered message of the owner as an owner message between the replies of
its segments. It MUST show a host message as `background-jobs` requires. It MUST show the
`interrupted` item as a muted notice. When the queue of the Chat is paused and holds one or more pending
`owner` items, the web MUST label the queue as paused.

#### Scenario: A reload shows the segments

- **WHEN** the owner reloads a Chat whose Run delivered one interrupt
- **THEN** the transcript shows the first reply, the interrupted notice, the owner message, and the second reply

#### Scenario: A failed Run shows a paused queue

- **WHEN** a Run fails while two queue items are pending
- **THEN** the stack labels the queue as paused, and the Continue action stays available

#### Scenario: A held notice alone does not label a paused queue

- **WHEN** the Chat has no live Run and its only pending item is a `notice` item
- **THEN** the stack shows the notice and no paused label

#### Scenario: A live Run does not remove the paused label

- **WHEN** the queue is paused with one owner item, and a Run that a host message started is live
- **THEN** the stack still labels the queue as paused
