# Run steering delta

## MODIFIED Requirements

### Requirement: A pending item records a producer and a sender

Each pending item MUST record its producer kind, sender reference, mode, parts, and attachments. It MUST record the model selector and effort of the send, or none, as `model-roles` specifies. It MUST record its state and order. The item MUST record the permission mode of the send if a send exists. Its state MUST be `pending`, `delivered`, or `withdrawn`.

This capability MUST accept `owner`, `job`, and `monitor` as producer kinds. An `owner` item MUST have an empty sender reference. A `job` item MUST have mode `notice`, no parts, and the job of `background-jobs` as its sender reference. A `job` item MUST record the model selector, effort, permission mode, and origin of the Run that started the job. A `monitor` item MUST have mode `notice`, no parts, and the monitor ID as its sender reference. A `monitor` item MUST NOT supply Run settings. `resource-monitoring` specifies how to select the permission mode when a monitor starts a Run.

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

### Requirement: A notice item is delivered as a steer is

At each step boundary, the Run MUST deliver every eligible pending `notice` item with the pending `steer` items in their order. An interrupt MUST also deliver every eligible pending notice. A notice MUST NOT stop a model response. An eligible notice at the final answer MUST continue the Run as a pending `steer` item does. A reply that a delivery with cause `notice` closes MUST record usage status `completed`. For a monitor notice, `resource-monitoring` specifies the additional admission checks.

#### Scenario: A job settles during the final answer

- **WHEN** a job settles as the model writes its final answer
- **THEN** the Run stays non-terminal after that answer
- **AND** its next model request holds the notice

#### Scenario: A job settles during a model response

- **WHEN** a job settles as the model streams a response with a tool call
- **THEN** the response and tool call complete
- **AND** the Run gets the notice after the tool result

### Requirement: Only the system creates a notice item

A Chat send MUST NOT create a `notice` item. A send with `delivery: "notice"` MUST get 400. A `PATCH` with `mode` on a `notice` item MUST get 400 and MUST NOT change the item. `DELETE` on a pending notice MUST withdraw it. Withdrawal of a monitor notice MUST NOT stop the monitor. On confirmed loss of source access, Stead MUST withdraw the monitor notice. `GET /api/v1/chats/:chatId/deliveries` MUST show the producer kind of each authorized pending notice. It MUST show the job locator and state for a job notice. It MUST show the monitor ID and source for an admitted monitor notice.

#### Scenario: The owner cannot make a notice an interrupt

- **WHEN** the Owner sends `PATCH` with `mode: "interrupt"` for a pending `notice` item
- **THEN** the API answers 400 and the item stays a pending notice

#### Scenario: A send cannot forge a notice

- **WHEN** the Owner sends a Chat message with `delivery: "notice"`
- **THEN** the API answers 400 and stores no item

### Requirement: A steer and a notice signal the worker

Admission of a `steer` item or a job notice MUST signal the worker that executes the Run, also in another process. The worker MUST make each open call of a tool that yields return early. A monitor notice MUST NOT cause an open call to return early. The stored item MUST stay the source of truth. If the signal does not arrive, the Run MUST find the item at its next step boundary at the latest.

#### Scenario: A steer reaches a dedicated worker

- **WHEN** the API and worker run in different processes and the Owner steers during a host `bash` call
- **THEN** the call returns `backgrounded` before its foreground bound

#### Scenario: A lost signal delays the steer

- **WHEN** the signal for a steer does not reach the worker during a host `bash` call
- **THEN** the call returns at its foreground bound and the Run gets the steer at that boundary

#### Scenario: Monitor progress does not promote a foreground tool call

- **WHEN** an eligible monitor batch arrives during a foreground `bash` call in the same Chat
- **THEN** the notice does not cause the foreground call to return early
- **AND** the Run can receive the notice at its next safe boundary

### Requirement: A delivered notice keeps the settings of the Run

A delivered `notice` item MUST NOT change the Run's model, effort, or permission mode. The settings of the notice MUST NOT affect a Run that already exists. `background-jobs` defines settings for a Run that starts from a job notice. `resource-monitoring` defines permission mode for a Run that starts from a monitor notice.

#### Scenario: A notice from a job of another model

- **WHEN** a job that a Run on model `A` started settles during a Run on model `B`
- **THEN** the next segment of that Run uses model `B`
