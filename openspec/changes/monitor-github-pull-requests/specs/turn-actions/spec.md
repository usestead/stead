# Spec Delta

## MODIFIED Requirements

### Requirement: An owner starts a follow-up Run on the latest turn

An owner MUST start a follow-up through `POST /api/v1/chats/:chatId/messages/:userMessageId/runs`. That message MUST already have a Run. It MUST be the highest-sequence user turn after exclusion of digest-only host carriers and monitor access messages. Ordinary owner messages and job-delivery host messages MUST retain their turn semantics.

The newest Run MUST remain a turn Run of that message. No checkpoint can absorb the target. The Chat MUST remain unarchived. The result MUST use the same AG-UI 1.0 stream as a Chat send. A later digest-only carrier or monitor access message MUST NOT block an otherwise eligible Continue or Regenerate.

#### Scenario: A follow-up request on the latest turn starts a Run

- **WHEN** the owner sends a valid follow-up request for the latest user message of a Chat with no live Run
- **THEN** the API creates a new Run for that message
- **AND** the first event of the stream is `RUN_STARTED` whose `runId` is the new Run id and whose `threadId` is the Chat id

#### Scenario: A follow-up request on an older turn is refused

- **WHEN** the owner sends a follow-up request for a user message that has a newer user message after it
- **THEN** the API answers 409
- **AND** it creates no Run and changes no message

#### Scenario: A follow-up request on an archived Chat is refused

- **WHEN** the owner sends a follow-up request for the latest user message of an archived Chat
- **THEN** the API answers with the error that a chat send to that Chat gets
- **AND** it creates no Run

#### Scenario: A follow-up request for another owner's Chat reveals nothing

- **WHEN** user B sends a follow-up request that names a Chat or a user message of user A
- **THEN** the API answers 404 before it reads any job state
- **AND** it creates no Run, expires no Run, and changes no message of user A

#### Scenario: A follow-up after a compaction Run is refused

- **WHEN** the newest Run of a Chat is a compaction Run, and the owner sends a Regenerate request for the latest user message
- **THEN** the API answers 409 and creates no Run

#### Scenario: A follow-up after a compact at the final answer is refused

- **WHEN** a turn Run compacted at its final answer and completed, and the owner sends a Regenerate request for its user message
- **THEN** the API answers 409 and creates no Run

#### Scenario: A digest companion is not a later turn

- **WHEN** pre-step compaction publishes a companion above an unabsorbed user message and its turn Run then fails
- **THEN** an otherwise eligible Continue or Regenerate remains admitted for that message
- **AND** the digest carrier starts no Run and creates no later-turn conflict

#### Scenario: A monitor access message is not a later turn

- **WHEN** a turn Run fails and a pull request monitor then posts a lost-access host message
- **THEN** an otherwise eligible Continue or Regenerate remains admitted for that turn
