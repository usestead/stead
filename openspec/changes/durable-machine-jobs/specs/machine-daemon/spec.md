# machine-daemon delta

## ADDED Requirements

### Requirement: A job runs under a supervisor of its own

The daemon MUST start each job through a job supervisor: a separate process that starts the command, records its
output, enforces its lifetime, and writes its result. The end of the daemon MUST NOT end a supervisor or its command.
The command and its environment MUST NOT be in the arguments of the supervisor. The environment MUST NOT be in a file.
A replaced or deleted binary MUST NOT stop the running daemon from starting a job.

#### Scenario: The daemon crashes during a job

- **WHEN** the daemon is killed while a job prints one line each second, and three seconds pass
- **THEN** the output file has the lines of these three seconds

#### Scenario: The lifetime ends without a daemon

- **WHEN** the daemon is killed, and the lifetime of a job ends before another daemon starts
- **THEN** the process group is empty, and the next daemon reports the job as `timed_out`

#### Scenario: The command cannot start

- **WHEN** the Machine has no `bash`
- **THEN** the start is refused as unavailable, and no job directory remains

#### Scenario: The binary was replaced

- **WHEN** another file replaces the binary while the daemon runs, and a start arrives
- **THEN** the job runs

#### Scenario: A stop during the start

- **WHEN** a stop reaches the supervisor of a job before it decided to start the command
- **THEN** the job is `cancelled`, and the command never runs

### Requirement: The result of a job never changes

A job MUST have one status record, and the first one that is written MUST stay.

#### Scenario: A late result after an unproved stop

- **WHEN** a stop was not proved, the job is `lost`, and its command ends later with an exit code
- **THEN** the job stays `lost` with the cause `cancel_unproved`

#### Scenario: The supervisor ends after an unproved stop

- **WHEN** a stop was not proved, and the supervisor of the job ends later, under the same daemon or a later one
- **THEN** the daemon ends the process group of the command as for a job without a supervisor, and the job stays
  `lost` with the cause `cancel_unproved`

## MODIFIED Requirements

### Requirement: A restarted daemon reports unfinished jobs as lost

At start the daemon MUST take over each job whose supervisor is alive. The job stays `running`, a stop reaches it, and
it settles with the result of its supervisor. A job that ended while no daemon ran MUST settle with the result that
its supervisor wrote. A job without a result and without a supervisor MUST settle as `lost`. The cause MUST be
`machine_rebooted` when the stored boot id differs, and `daemon_restarted` for a job that never had a supervisor.
Otherwise the daemon MUST end the process group of the
command, if its leader is still the process that the supervisor started. It MUST report no cause after the proof
that the group is empty, and `cancel_unproved` without that proof. The output of each of these jobs MUST stay readable. The daemon MUST NOT
decide by a process id whether a supervisor is alive.

#### Scenario: A job of a crashed daemon is lost

- **WHEN** a daemon from before the job supervisors stops while a job runs, and a new daemon starts
- **THEN** the job is `lost` with cause `daemon_restarted` and its partial output is readable

#### Scenario: A job outlives its daemon

- **WHEN** the daemon stops while a job runs, a new daemon starts, and the command then exits with code 3
- **THEN** the job is `running` after the start, and later `failed` with the exit code 3 and its complete output

#### Scenario: A job ends while no daemon runs

- **WHEN** the daemon stops while a job runs, the command exits with code 0, and a new daemon starts
- **THEN** the job is `succeeded`, with the time of its real end

#### Scenario: A stop after a takeover

- **WHEN** a new daemon took over a job, and the installation cancels it
- **THEN** the process group is empty, and the job is `cancelled`

#### Scenario: The supervisor is killed

- **WHEN** the supervisor of a job is killed after it recorded the process of the command
- **THEN** the process group of the command is empty, the job is `lost` without a cause, and its partial output is
  readable

#### Scenario: Nobody recorded the process

- **WHEN** the supervisor of a job is killed after it started the command and before it recorded the process
- **THEN** the job is `lost` with the cause `cancel_unproved`, and the daemon does not claim that the command ended

#### Scenario: The process id belongs to another process

- **WHEN** the supervisor of a job is killed, and the recorded process id belongs to another process by then
- **THEN** the daemon kills nothing, and the job is `lost` with the cause `cancel_unproved`

#### Scenario: The Machine restarts

- **WHEN** the Machine restarts while a job runs
- **THEN** the job is `lost` with the cause `machine_rebooted`

#### Scenario: A result from before the restart of the Machine

- **WHEN** a supervisor wrote a result, and the Machine restarts before the daemon reported it
- **THEN** the job settles with that result

#### Scenario: The daemon ends during a start

- **WHEN** the daemon made the directory of a job and is killed before the supervisor has its lock
- **THEN** the next daemon either takes the job over, or reports it `lost` and its command never runs

### Requirement: A Machine owns its capacity limits

The Machine MUST read its running-job limit and its per-stream output ceiling
from `config.toml`, with defaults of 32 running jobs and 64 MiB. At the output
ceiling the supervisor MUST stop recording the stream, mark the job truncated, and
keep the process running.
The running-job limit MUST count each job that is `running`, also one that the daemon took over. A `lost` outcome
MUST NOT claim that an earlier process group stopped. After the end of a supervisor, a surviving group remains outside
that count and requires inspection of the environment. This limit is not an OS process quota.

#### Scenario: The running-job limit refuses a new job

- **WHEN** 32 jobs run and a start arrives
- **THEN** the daemon answers RESOURCE_EXHAUSTED with reason `job_limit`

#### Scenario: Jobs from before a restart count

- **WHEN** the limit is 1, the daemon restarts while a job runs, and a start arrives
- **THEN** the daemon answers RESOURCE_EXHAUSTED with reason `job_limit`

### Requirement: An outdated daemon is replaced when it runs no job

`attach` MUST compare the running daemon's build id with its own. When they
differ, `attach` MUST stop the running daemon and start its own binary, unless a running job has no live supervisor. In
that case the running daemon MUST keep serving.
Replacement ends the old daemon's open calls. A mutation whose result is lost
MUST settle as `outcome_unknown` under the native effect fence and MUST NOT be
sent again. An affected MCP session MUST close; a later call may open a new
session. Draining other open calls before replacement is outside this change.

#### Scenario: A rebuilt binary applies on the next attach

- **WHEN** the binary changed and the running daemon has no job
- **THEN** the next attach serves from a daemon that reports the new build id

#### Scenario: A rebuilt binary applies while a job runs

- **WHEN** the binary changed, and the running daemon has a job with a live supervisor
- **THEN** the next attach serves from a daemon that reports the new build id, and the job is still `running`

#### Scenario: A daemon from before the supervisors

- **WHEN** the running daemon started a job without a supervisor, and the binary changed
- **THEN** the running daemon keeps serving until that job ends
