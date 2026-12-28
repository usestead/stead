## MODIFIED Requirements

### Requirement: A tool can yield to a steer

A tool can declare that it yields. `wait` and `bash` on the Stead host MUST yield, and no other
tool does. A steer, an interrupt, a job notice, or an eligible `chat` item of `chat-messaging` can signal the Run. A host `bash` call that
yields MUST begin promotion before the command completes. Its final result waits for the authoritative durable outcome. No model step or delivery advances while that outcome is unresolved. A successful promotion continues as a job of `background-jobs`. A `wait` call that
yields follows its own settlement rules.

#### Scenario: A read does not yield

- **WHEN** the owner sends a steer while a `read` of a web locator runs
- **THEN** the `read` finishes with its own result before the steer is delivered

#### Scenario: Two commands yield at one signal

- **WHEN** two host `bash` calls of one step run in the foreground, and the owner sends a steer
- **THEN** both calls return `backgrounded`, and both commands continue
