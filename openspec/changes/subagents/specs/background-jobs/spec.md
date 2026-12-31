## MODIFIED Requirements

### Requirement: The stop tool ends listed jobs

`stop` MUST accept 1 to 16 locators, each of a job or of a subagent. `subagents` defines the stop of
a subagent. A call that names a job needs a local Machine, as `tool-calling` defines. When one locator
then names no job and no subagent of this Chat, `stop` MUST return `not_found` and MUST stop nothing.
Otherwise it MUST stop each running job and return each state. Settled
jobs MUST keep their states. A stopped job MUST name the stopper `assistant`. A settled state
reported by `stop` MUST consume its notice in the transaction that records the result. After
5 seconds without settlement, `stop` MUST report `running` and consume no notice.

#### Scenario: The model stops a monitor

- **WHEN** the model calls `stop` with `job://bash-4`, and that job is `running`
- **THEN** the result names the job as `cancelled`, and its recording transaction withdraws the notice

#### Scenario: One target is unknown

- **WHEN** the model calls `stop` with a running job of this Chat and a Chat that this Chat did not create
- **THEN** the call returns `not_found`, and the job continues

#### Scenario: A settled job keeps its state

- **WHEN** the model calls `stop` with a job in state `succeeded`
- **THEN** the result names the job as `succeeded`

#### Scenario: A stop that settles late

- **WHEN** the model calls `stop`, and the worker of the job does not settle it within 5 seconds
- **THEN** the result names the job as `running` with a recorded stop request

#### Scenario: A late stop gets a notice

- **WHEN** `stop` reports a job as `running`, and it settles later as `cancelled`
- **THEN** the Chat has one pending notice for that job, naming the stopper `assistant`

#### Scenario: A cancelled stop keeps the notice

- **WHEN** a job settles during `stop`, and the Run is cancelled before its result is recorded
- **THEN** the Chat keeps the pending notice for that job
