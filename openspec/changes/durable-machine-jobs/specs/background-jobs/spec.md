# background-jobs delta

## MODIFIED Requirements

### Requirement: Daemon facts determine when a job is lost

A job MUST settle as `lost`, with its outcome unknown, when its daemon reports it `lost`. It MUST also settle so when
the daemon does not know the job after the creating attempt has ended, or when the daemon instance id changed. The read MUST name the
cause and tell the model to check the environment. When the daemon reports no cause, the read MUST say that the cause
is not known. A known start refusal
MUST remove the unstarted binding and return a known refusal, not a lost job. A restart of the daemon MUST NOT settle a
job that has a live supervisor.

#### Scenario: A restarted daemon loses a running job

- **WHEN** the daemon restarts while a job without a supervisor runs
- **THEN** the job settles `lost` with the cause that the Machine daemon restarted

#### Scenario: A restarted daemon keeps a running job

- **WHEN** the daemon restarts while a job runs, and the job then succeeds
- **THEN** the job stays `running` until its end, settles `succeeded`, and gives one job notice

#### Scenario: A job without its supervisor is lost

- **WHEN** the supervisor of a job is killed, and its daemon proves that nothing of the command is left
- **THEN** the job settles `lost`, and the read says that the job ended without a result for an unknown reason

#### Scenario: A command that may go on

- **WHEN** the supervisor of a job is killed, and its daemon has no such proof
- **THEN** the job settles `lost`, the read says that the stop was not proved, and the Chat cannot be deleted

#### Scenario: A foreground command during a restart

- **WHEN** the daemon restarts after it confirmed the start of a foreground command
- **THEN** the command becomes a background job, and later settles with its real result
