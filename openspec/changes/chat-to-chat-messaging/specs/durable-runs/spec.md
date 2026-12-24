## MODIFIED Requirements

### Requirement: A Run starts to wait only when nothing is pending

The move to `awaiting_jobs` MUST be one attempt-fenced transaction. Its checks MUST serialize
with settlement through the Chat row lock. Each listed job MUST still be `running`, with no
cancellation or pending `steer`, `interrupt`, or `notice`. No eligible `chat` item of `chat-messaging`
MUST be pending. A failed check MUST return `wait`
in the same attempt without suspension.

#### Scenario: A job settles just before the wait

- **WHEN** a listed job settles after the model calls `wait` and before the Run records the wait
- **THEN** the Run does not enter `awaiting_jobs`, and the `wait` returns the settlement

#### Scenario: An eligible chat item is pending before the wait

- **WHEN** an eligible `chat` item becomes pending after the model calls `wait` and before the Run records the wait
- **THEN** the Run does not enter `awaiting_jobs`, and the `wait` returns

### Requirement: One waker resumes a Run that waits

A waker is a job settlement, an admitted `steer` or `interrupt`, cancellation, or the deadline
job. An eligible `chat` item of `chat-messaging` is also a waker. A pending `queue` item is not a waker. One conditional update of the wake generation MUST
move the Run from `awaiting_jobs` to `queued`. Only its winner MUST insert the next job in that
transaction, unless the winner is the current deadline job. Each wait MUST have a new generation.

#### Scenario: A settlement and a steer arrive together

- **WHEN** a listed job settles in the same moment in which the owner sends a steer
- **THEN** one queue job resumes the Run
- **AND** the resumed step holds the `wait` result, and the steer is delivered at that boundary

#### Scenario: A late deadline job does nothing

- **WHEN** a settlement woke a Run, the Run then waits again, and the deadline job of the first wait starts
- **THEN** that job changes nothing, because its wake generation is not the current one

#### Scenario: A Chat-to-Chat message wakes a Run

- **WHEN** an eligible `chat` item becomes pending while its Chat has a Run in `awaiting_jobs`
- **THEN** one queue job resumes the Run, and the Run takes the item at that boundary
