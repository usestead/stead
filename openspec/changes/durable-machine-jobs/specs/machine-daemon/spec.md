# machine-daemon delta

## ADDED Requirements

### Requirement: A job runs under a runner of its own

The daemon MUST start each job through a job runner: a separate process that starts the command, records its
output, enforces its lifetime, and writes its result. The end of the daemon MUST NOT end a runner or its command.
The command, its environment, and its directory MUST NOT be in the arguments of the runner. The environment MUST NOT
be in a file.

#### Scenario: The daemon crashes during a job

- **WHEN** the daemon is killed while a job prints one line each second, and ten seconds pass
- **THEN** the output file has the lines of these ten seconds

#### Scenario: The lifetime ends without a daemon

- **WHEN** the daemon is killed, and the lifetime of a job ends before another daemon starts
- **THEN** the runner kills the process group, and the next daemon reports the job as `timed_out`

#### Scenario: The command cannot start

- **WHEN** the Machine has no `bash`
- **THEN** the start is refused as unavailable, and no job directory remains

### Requirement: The result of a job never changes

A job MUST have one status record, and the first one that is written MUST stay.

#### Scenario: A late result after an unproved stop

- **WHEN** a stop was not proved, the job is `lost`, and its runner ends later with an exit code
- **THEN** the job stays `lost` with the cause `cancel_unproved`

## MODIFIED Requirements

### Requirement: A restarted daemon reports unfinished jobs as lost

At start the daemon MUST take over each job whose runner is alive: the job stays `running`, a stop reaches it, and it
settles with the result of its runner. A job that ended while no daemon ran MUST settle with the result that its runner
wrote. A job without a result and without a runner MUST settle as `lost`. The cause MUST be `machine_rebooted` when the
stored boot id differs, `daemon_restarted` for a job that never had a runner, and `runner_gone` otherwise. The output
of each of these jobs MUST stay readable. The daemon MUST NOT decide by a process id whether a runner is alive.

#### Scenario: A job of a crashed daemon is lost

- **WHEN** a daemon from before the job runners stops while a job runs, and a new daemon starts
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

#### Scenario: The runner is killed

- **WHEN** the runner of a job is killed
- **THEN** the job is `lost` with the cause `runner_gone`, and its partial output is readable

#### Scenario: The Machine restarts

- **WHEN** the Machine restarts while a job runs
- **THEN** the job is `lost` with the cause `machine_rebooted`

#### Scenario: A result from before the restart of the Machine

- **WHEN** a runner wrote a result, and the Machine restarts before the daemon reported it
- **THEN** the job settles with that result

### Requirement: An unproved stop settles a job as lost

`JobService.CancelJob` and the end of a job's lifetime MUST kill the job's process group, and then each process that left
the group and that the runner can still reach. They MUST prove within a bounded stop budget that none is left. When the
proof succeeds, the job MUST settle `cancelled` or `timed_out`. When it fails, or when the runner does not answer, the
job MUST settle `lost` with the cause `cancel_unproved`, and the daemon MUST NOT report the process group as stopped.
A settled job, including such a `lost` job, MUST NOT count toward the running-job limit.

#### Scenario: A stop that cannot be proved is lost

- **WHEN** `CancelJob` kills a job's group and a process of that group survives the stop budget
- **THEN** the job settles `lost` with cause `cancel_unproved`
- **AND** the job no longer counts toward the running-job limit

#### Scenario: A process that left the group

- **WHEN** a command starts a process in a session of its own, and the installation cancels the job
- **THEN** that process has ended, and the job is `cancelled`

#### Scenario: A normal end leaves a detached process alone

- **WHEN** a command starts a process in a session of its own and then exits with code 0
- **THEN** the job is `succeeded`, and that process continues

### Requirement: A Machine owns its capacity limits

The Machine MUST read its running-job limit and its per-stream output ceiling
from `config.toml`, with defaults of 32 running jobs and 64 MiB. At the output
ceiling the runner MUST stop recording the stream, mark the job truncated, and
keep the process running.
The running-job limit MUST count each job that is `running`, also one that the daemon took over. A `lost` outcome
MUST NOT claim that an earlier process group stopped; after the end of a runner, a surviving group remains outside
that count and requires inspection of the environment. This limit is not an OS process quota.

#### Scenario: The running-job limit refuses a new job

- **WHEN** 32 jobs run and a start arrives
- **THEN** the daemon answers RESOURCE_EXHAUSTED with reason `job_limit`

#### Scenario: Jobs from before a restart count

- **WHEN** the limit is 1, the daemon restarts while a job runs, and a start arrives
- **THEN** the daemon answers RESOURCE_EXHAUSTED with reason `job_limit`

### Requirement: An outdated daemon is replaced when it runs no job

`attach` MUST compare the running daemon's build id with its own. When they
differ, `attach` MUST stop the running daemon and start its own binary, unless a running job has no live runner. In
that case the running daemon MUST keep serving.
Replacement ends the old daemon's open calls. A mutation whose result is lost
MUST settle as `outcome_unknown` under the native effect fence and MUST NOT be
sent again. An affected MCP session MUST close; a later call may open a new
session. Draining other open calls before replacement is outside this change.

#### Scenario: A rebuilt binary applies on the next attach

- **WHEN** the binary changed and the running daemon has no job
- **THEN** the next attach serves from a daemon that reports the new build id

#### Scenario: A rebuilt binary applies while a job runs

- **WHEN** the binary changed, and the running daemon has a job with a live runner
- **THEN** the next attach serves from a daemon that reports the new build id, and the job is still `running`

#### Scenario: A daemon from before the runners

- **WHEN** the running daemon started a job without a runner, and the binary changed
- **THEN** the running daemon keeps serving until that job ends
