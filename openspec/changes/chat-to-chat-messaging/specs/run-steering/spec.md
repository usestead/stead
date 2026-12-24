## MODIFIED Requirements

### Requirement: A pending item records a producer and a sender

Each pending item MUST record its producer kind, sender reference, mode, parts, and attachments. It MUST record the model selector and effort of the send, or none, as `model-roles` specifies. It MUST record its state and order. The item MUST record the permission mode of the send if a send exists. Its state MUST be `pending`, `delivered`, or `withdrawn`.

This capability MUST accept `owner`, `job`, `monitor`, and `chat` as producer kinds. An `owner` item MUST have an empty sender reference. A `job` item MUST have mode `notice`, no parts, and the job of `background-jobs` as its sender reference. A `job` item MUST record the model selector, effort, permission mode, and origin of the Run that started the job. A `monitor` item MUST have mode `notice`, no parts, and the monitor ID as its sender reference. A `monitor` item MUST NOT supply Run settings. `resource-monitoring` specifies how to select the permission mode when a monitor starts a Run.

A `chat` item MUST have mode `chat` and the sender Chat of `chat-messaging` as its sender reference. No other producer kind can have mode `chat`. A `chat` item MUST record the kind and the body of its Chat-to-Chat message. It MUST record the source Run, the permission mode of that Run, and its write chain. A `chat` item MUST NOT supply a model selector or an effort. The rules of this capability for a `notice` item MUST NOT apply to a `chat` item. `chat-messaging` specifies its delivery.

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
