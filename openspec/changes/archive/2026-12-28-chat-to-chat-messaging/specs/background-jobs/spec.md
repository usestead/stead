## MODIFIED Requirements

### Requirement: A wait ends early without a settlement

A `wait` MUST end with `ended: "timeout"` when its timeout passes. It MUST end with
`ended: "interrupted"` when a steer, an interrupt, or a notice for a job outside its list
arrives. An eligible `chat` item of `chat-messaging` MUST end it in the same way. The result MUST list each job with its state, and the jobs MUST NOT stop. For a job that
is still `running`, it MUST say: "The jobs continue in the background. You get a notice when one
of them settles." It MUST NOT promise a notice for a settled job.

#### Scenario: A steer ends a wait

- **WHEN** the model waits on a build and the owner sends a steer
- **THEN** the `wait` returns `ended: "interrupted"`, the build stays `running`, and the steer is delivered at that boundary

#### Scenario: Another job ends a wait

- **WHEN** the model waits on `job://bash-4`, and `job://bash-5` fails
- **THEN** the `wait` returns `ended: "interrupted"`, and the notice for `job://bash-5` is delivered at that boundary

#### Scenario: A Chat-to-Chat message ends a wait

- **WHEN** the model waits on a build, and an eligible `chat` item becomes pending
- **THEN** the `wait` returns `ended: "interrupted"`, the build stays `running`, and the Run takes the item at that boundary

### Requirement: A Run that the host starts uses the settings of its notice

A notice MUST record the model selector, the effort, the permission mode, and the origin of the Run
that started its job. A Run that a job notice starts MUST use the settings of the first pending notice.
It resolves the selector as `model-roles` defines. The system MUST validate those settings as
`run-steering` validates a queue item. When they are no longer valid, a Run MUST NOT start, and the
notices MUST stay pending. `chat-messaging` specifies the settings of a Run that a Chat-to-Chat
message starts.

#### Scenario: The recorded mode is no longer enabled

- **WHEN** a job started under `bypass`, and the operator removed `bypass` before the job settles
- **THEN** no Run starts, and the notice stays pending

#### Scenario: A notice uses the hold of the Chat

- **WHEN** a job started on a `@coding` Run, and the Chat has a fallback hold on `sonnet` when the job settles on an idle Chat
- **THEN** the Run that the host starts uses `sonnet`
