## MODIFIED Requirements

### Requirement: The stop tool is a host-capability tool

`stop` MUST have the `execute_code` classification, and it MUST be in the exact host-capability
set. It MUST be available only when `bash` or `task` is available. Its retry policy is this:
a retried `stop` call requests the stop again, and a job or a subagent that is already settled keeps
its state. `wait` MUST have the `read_only` classification.

#### Scenario: Stop is advertised with bash

- **WHEN** `bash` and `stop` are offered, and `machines.default` is configured
- **THEN** the system advertises `stop`

#### Scenario: Stop is advertised with task alone

- **WHEN** `task` and `stop` are offered, and `bash` is not offered
- **THEN** the system advertises `stop`

#### Scenario: Stop of a job without a local Machine

- **WHEN** the process has no local Machine, and a call names a job
- **THEN** the call returns `executor_unavailable` before it looks up a target, and nothing stops

#### Scenario: Stop without host authority is not advertised

- **WHEN** `stop` is offered, and neither `bash` nor `task` is offered
- **THEN** the system does not advertise `stop` and does not execute it
