## MODIFIED Requirements

### Requirement: A turn that a host message started accepts follow-up Runs

A host message of `background-jobs` that has a Run MUST accept a follow-up Run under the rules for a user message. The request MUST name the id of the host message. A Continue or a Regenerate of that turn MUST keep the host message and its context items. `chat-messaging` specifies what such a Run sends to a sender Chat.

#### Scenario: A Continue after a host-started Run failed

- **WHEN** a notice starts a Run, the Run fails, and the owner chooses Continue
- **THEN** the Continue Run starts on the host message, and its first request carries the same `job` context item

#### Scenario: A Continue after a message-started Run failed

- **WHEN** a Chat-to-Chat message starts a Run, the Run fails after it stored a part of its reply, and the owner chooses Continue
- **THEN** the Continue Run starts on the host message, and its first request carries the same `chat-message` context item
