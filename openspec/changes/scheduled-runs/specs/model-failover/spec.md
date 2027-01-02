# model-failover

## MODIFIED Requirements

### Requirement: Every Run records its origin

Each Run MUST record its origin: `owner`, `agent`, or `schedule`. A send, a Continue, a Regenerate, a queue item, and a `/compact` MUST start an `owner` Run. A Run that a Chat-to-Chat message of `chat-messaging` starts MUST record `agent`. A Run that a due schedule of `scheduled-runs` starts MUST record `schedule`. A job-notice Run MUST take the origin of the Run that started its job. The Chat of the Run MUST NOT change its origin.

#### Scenario: A send starts an owner Run

- **WHEN** the owner sends a message
- **THEN** the Run records origin `owner`

#### Scenario: A job notice inherits the origin

- **WHEN** an `agent` Run starts a background job, and the job settles on an idle Chat
- **THEN** the job-notice Run records origin `agent`

#### Scenario: A Chat-to-Chat message starts an agent Run

- **WHEN** an `owner` Run of Chat A writes to Chat B, and the message starts a Run there
- **THEN** the Run of Chat B records origin `agent`

#### Scenario: A due schedule starts a schedule Run

- **WHEN** a schedule fires, and its Run starts a background job that settles after the Run
- **THEN** both the Run and the job-notice Run record origin `schedule`

### Requirement: The operator declares a failover matrix

A top-level `failover` object MUST be the instance default matrix. A role can hold its own `failover`.
A matrix holds Run origins `owner`, `agent`, and `schedule`, and each holds the groups `availability`, `access`,
and `quota`. A cell MUST be `on` or `off`. A `quota` cell can also be `{ switchAfterSeconds: N }`.

#### Scenario: An unknown origin fails startup

- **WHEN** `failover` holds the key `event`
- **THEN** startup fails, and the error names `failover.event`

#### Scenario: A non-positive threshold fails startup

- **WHEN** a `quota` cell is `{ switchAfterSeconds: 0 }`
- **THEN** startup fails, and the error names that cell

#### Scenario: Only scheduled Runs switch

- **WHEN** `failover` sets only `schedule.availability: "on"`, and the model of an `owner` Run is overloaded
- **THEN** that Run does not switch, and a `schedule` Run on the same role does
