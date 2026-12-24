## MODIFIED Requirements

### Requirement: Every Run records its origin

Each Run MUST record its origin: `owner` or `agent`. A send, a Continue, a Regenerate, a queue item, and a `/compact` MUST start an `owner` Run. A Run that a Chat-to-Chat message of `chat-messaging` starts MUST record `agent`. A job-notice Run MUST take the origin of the Run that started its job. The Chat of the Run MUST NOT change its origin.

#### Scenario: A send starts an owner Run

- **WHEN** the owner sends a message
- **THEN** the Run records origin `owner`

#### Scenario: A job notice inherits the origin

- **WHEN** an `agent` Run starts a background job, and the job settles on an idle Chat
- **THEN** the job-notice Run records origin `agent`

#### Scenario: A Chat-to-Chat message starts an agent Run

- **WHEN** an `owner` Run of Chat A writes to Chat B, and the message starts a Run there
- **THEN** the Run of Chat B records origin `agent`
