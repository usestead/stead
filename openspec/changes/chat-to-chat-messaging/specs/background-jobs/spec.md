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
