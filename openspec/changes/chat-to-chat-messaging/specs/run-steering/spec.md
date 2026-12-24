## MODIFIED Requirements

### Requirement: A pending item records a producer and a sender

Each pending item MUST record its producer kind, sender reference, mode, parts, and attachments. It MUST record the model selector and effort of the send, or none, as `model-roles` specifies. It MUST record its state and order. The item MUST record the permission mode of the send if a send exists. Its state MUST be `pending`, `delivered`, or `withdrawn`.

This capability MUST accept `owner`, `job`, `monitor`, and `chat` as producer kinds. An `owner` item MUST have an empty sender reference. A `job` item MUST have mode `notice`, no parts, and the job of `background-jobs` as its sender reference. A `job` item MUST record the model selector, effort, permission mode, and origin of the Run that started the job. A `monitor` item MUST have mode `notice`, no parts, and the monitor ID as its sender reference. A `monitor` item MUST NOT supply Run settings. `resource-monitoring` specifies how to select the permission mode when a monitor starts a Run.

A `chat` item MUST have mode `chat`, no parts, and the sender Chat of `chat-messaging` as its sender reference. No other producer kind can have mode `chat`. A `chat` item MUST record the kind and the body of its Chat-to-Chat message. It MUST record the source Run, the permission mode of that Run, and its write chain. A `chat` item MUST NOT supply a model selector or an effort. The rules of this capability for a `notice` item MUST NOT apply to a `chat` item. `chat-messaging` specifies its delivery.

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

A Run can end `failed`, `cancelled`, or `expired`. Its pending `steer` and `interrupt` items MUST then become `queue` items before the other queue items, in their order. A pending item other than a `chat` item MUST NOT start a Run until the owner acts. `chat-messaging` specifies when a pending `chat` item starts a Run. The owner acts when they send a message, start a follow-up Run, send `/compact`, or change an item to `steer` or `interrupt`.

#### Scenario: A failed Run pauses the queue

- **WHEN** a Run fails while one steer and two queue items are pending
- **THEN** three queue items are pending, with the former steer first
- **AND** no Run starts until the owner acts

#### Scenario: A compact on a paused queue

- **WHEN** the queue is paused with two queue items, and the owner sends `/compact` to the idle Chat
- **THEN** a compaction Run starts, and the two items stay pending until it completes

#### Scenario: A chat item does not start a paused owner item

- **WHEN** the queue is paused with one owner queue item, and a Chat-to-Chat message arrives
- **THEN** no Run starts, and the owner queue item stays pending

### Requirement: A delivered message is a Run event

Each delivery MUST append one `run.delivered` event. The event MUST name the delivered message, its
items, and a `cause`. A compaction at the final answer with only command items stores no message and
is not a delivery: it appends no `run.delivered` event, and the Run completes. The cause is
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
