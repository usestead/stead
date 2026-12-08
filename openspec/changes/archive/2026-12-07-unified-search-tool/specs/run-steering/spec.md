## MODIFIED Requirements

### Requirement: Steer delivers at the next step boundary

A step boundary is the point after a model step and all tool results of that step, before the
next model request of the Run. At each step boundary, the Run MUST deliver every pending `steer`
item. A steer MUST NOT stop a model response, and it MUST NOT stop a tool call. A call of a tool
that yields under `tool-calling` is the one exception. That call returns early, and its work
continues.

#### Scenario: A steer during a tool call waits for the result

- **WHEN** the owner sends a steer while a `search` call of the Run runs
- **THEN** the call finishes and its result is stored
- **AND** the next model request of the same Run carries the steer after that result

#### Scenario: A steer during a model response waits for the step end

- **WHEN** the owner sends a steer while the model streams a response with a tool call
- **THEN** the response and its tool call complete
- **AND** the steer is delivered after the result of that call

#### Scenario: A steer during a host command returns the call

- **WHEN** the owner sends a steer while a host `bash` call of the Run runs in the foreground
- **THEN** the call returns `backgrounded` with a job locator, and the command continues
- **AND** the next model request of the same Run carries the steer after that result
