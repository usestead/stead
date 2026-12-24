## MODIFIED Requirements

### Requirement: A pending item records a producer and a sender

Each pending item MUST record its producer kind, sender reference, mode, parts, and attachments. It MUST record the model selector and effort of the send, or none, as `model-roles` specifies. It MUST record its state and order. The item MUST record the permission mode of the send if a send exists. Its state MUST be `pending`, `delivered`, or `withdrawn`.

This capability MUST accept `owner`, `job`, `monitor`, and `chat` as producer kinds. An `owner` item MUST have an empty sender reference. A `job` item MUST have mode `notice`, no parts, and the job of `background-jobs` as its sender reference. A `job` item MUST record the model selector, effort, permission mode, and origin of the Run that started the job. A `monitor` item MUST have mode `notice`, no parts, and the monitor ID as its sender reference. A `monitor` item MUST NOT supply Run settings. `resource-monitoring` specifies how to select the permission mode when a monitor starts a Run.

A `chat` item MUST have mode `notice` and the sender Chat of `chat-messaging` as its sender reference. It MUST record the kind and the body of its Chat-to-Chat message. It MUST record the source Run, the permission mode of that Run, and its write chain. A `chat` item MUST NOT supply a model selector or an effort. `chat-messaging` specifies when a `chat` item is eligible and which Run it starts.

#### Scenario: An owner item names its producer

- **WHEN** the Owner sends a queue item during a Run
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
- **THEN** the stored item of Chat B has producer kind `chat`, mode `notice`, and Chat A as its sender reference
- **AND** the item records the permission mode `default` and no model selector
