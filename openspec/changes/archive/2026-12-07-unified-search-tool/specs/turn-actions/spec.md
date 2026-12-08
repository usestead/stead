## MODIFIED Requirements

### Requirement: Regenerate replaces the reply of the latest turn

Regenerate MUST require a terminal latest Run of its target message. Any terminal status can qualify. Its first request MUST use history through the triggering message, with the effective checkpoint and digest companion.

Its dispatch MUST replace the old reply, including a completed reply. The old reply MUST remain only in its Run event log. A pre-dispatch failure MUST keep that reply. Replaced replies MUST remain unavailable to search and Chat reads.

#### Scenario: Regenerate replaces a completed answer with another model

- **WHEN** the owner regenerates a `completed` reply of model `A` with model `B`
- **THEN** the first model request of the new Run carries no part of the old reply
- **AND** after the new Run completes, the reply holds only the new answer and records model `B`

#### Scenario: Regenerate a turn with no reply

- **WHEN** the first Run of the latest user message failed at pickup, so the message has no reply, and the owner regenerates it
- **THEN** the API admits the Regenerate Run and its dispatch creates the reply

#### Scenario: A Regenerate that fails before dispatch keeps the old reply

- **WHEN** a Regenerate Run fails during preparation before its first model request
- **THEN** the old reply keeps its parts, its usage, and its eligibility

#### Scenario: A later attempt keeps its own salvaged answer

- **WHEN** the first attempt of a Regenerate Run completes the reply, and the Run stays live and starts a second attempt
- **THEN** the second attempt does not reset the reply, and the Run settles `completed` with that answer

#### Scenario: A replaced completed reply leaves search

- **WHEN** a Regenerate Run replaces a `completed` reply and then completes
- **THEN** a `search` over `chat://` omits that reply and its Chat read returns `not_found`
