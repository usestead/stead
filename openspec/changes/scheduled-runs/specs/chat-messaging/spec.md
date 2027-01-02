# chat-messaging

## MODIFIED Requirements

### Requirement: A Run that a message or a job starts joins a write chain

A Run that a Chat-to-Chat message starts MUST join the write chain of that message. A job-notice Run MUST join the write chain of the Run that started the job. With notices of several jobs, it MUST use the first pending notice. A monitor-triggered Run and a scheduled Run MUST each be on a new write chain.

#### Scenario: Two Chats share one write chain

- **WHEN** the owner sends in Chat A, its Run writes to Chat B, and the Run in Chat B writes to Chat A
- **THEN** the three Runs are on one write chain, and its count is 2

#### Scenario: A job-notice Run stays on the write chain

- **WHEN** a Run on a write chain with the count 10 starts a background job, and the job settles on an idle Chat
- **THEN** the job-notice Run is on that write chain

#### Scenario: Two jobs of a Run that sent nothing share its write chain

- **WHEN** a Run that sent no Chat-to-Chat message starts two background jobs, and each job later starts a job-notice Run
- **THEN** both job-notice Runs are on the write chain of that Run
- **AND** a message of the first Run adds to the count that limits the second
