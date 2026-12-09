# Background jobs delta

## MODIFIED Requirements

### Requirement: A notice starts a Run on an idle Chat

A job notice MUST start a Run when the Chat is idle and the job is `succeeded`, `failed`, or `timed_out`. The Chat is idle if it has no live Run, its latest Run is `completed`, and it is not archived. Stead MUST store one host message for all pending job notices and start one Run on it. It MUST NOT claim a monitor batch in that transaction. A notice for a `cancelled` or `lost` job MUST NOT start a Run. Stead MUST apply this rule to pending job notices after a compaction Run completes.

#### Scenario: A monitor wakes the Chat at night

- **WHEN** the latest Run of a Chat is `completed`, and its monitor job exits with code 0 at 03:00
- **THEN** one Run starts on a host message that holds the notice

#### Scenario: Two jobs settle together

- **WHEN** two jobs of an idle Chat settle in the same second
- **THEN** one Run starts, and its host message holds both notices

#### Scenario: A lost job starts no Run

- **WHEN** a job of an idle Chat settles as `lost`
- **THEN** no Run starts, and the notice stays pending

#### Scenario: A result during a compaction Run

- **WHEN** a job succeeds while a compaction Run is live, and the compaction Run then completes
- **THEN** one Run starts on a host message that holds the notice, after the checkpoint

#### Scenario: Settlement does not claim pending progress

- **WHEN** a job settles on an idle Chat while a progress batch is not eligible
- **THEN** the settlement starts the normal Run and the progress batch stays pending
