## MODIFIED Requirements

### Requirement: A foreground host command moves to the background

A foreground host `bash` call MUST start a move when it reaches the bound of `instance-config`. It MUST also start a move when a steer, interrupt, or job notice signals the Run. An eligible `chat` item of `chat-messaging` signals the Run in the same way. A successful move MUST return
`backgrounded`, keep the earlier output, and leave the command to run as a job. A failed move
MUST follow `A move that fails stops the command`.

#### Scenario: A long test suite passes the bound

- **WHEN** a host command still runs 120 seconds after its start, with the default bound
- **THEN** its call returns `backgrounded`, and the command continues as a job

#### Scenario: Output from before the move is kept

- **WHEN** a command prints 10 lines and then moves to the background
- **THEN** a `read` of the `stdout` of its job returns those 10 lines

#### Scenario: A Chat-to-Chat message moves a command to the background

- **WHEN** an eligible `chat` item becomes pending while a host command of the live Run is in the foreground
- **THEN** the call returns `backgrounded`, and the command continues as a job
