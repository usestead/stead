# background-jobs delta

## MODIFIED Requirements

### Requirement: Daemon facts determine when a job is lost

A job MUST settle as `lost`, with its outcome unknown, when its daemon reports
it `lost`, when the daemon does not know the job after the creating attempt
has ended, or when the daemon instance id changed. The read MUST name the
cause and tell the model to check the environment. A known start refusal
MUST remove the unstarted binding and return a known refusal, not a lost job. A restart of the daemon alone MUST NOT
settle a job.

#### Scenario: A restarted daemon loses a running job

- **WHEN** the daemon restarts while a job without a runner runs
- **THEN** the job settles `lost` with the cause that the Machine daemon restarted

#### Scenario: A restarted daemon keeps a running job

- **WHEN** the daemon restarts while a job runs, and the job then succeeds
- **THEN** the job stays `running` until its end, settles `succeeded`, and gives one job notice

#### Scenario: A job without its runner is lost

- **WHEN** the runner of a job is killed
- **THEN** the job settles `lost`, and the read says that its runner ended without a result

#### Scenario: A foreground command during a restart

- **WHEN** the daemon restarts during a foreground command
- **THEN** the command becomes a background job, and later settles with its real result
