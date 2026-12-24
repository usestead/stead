## ADDED Requirements

### Requirement: The write chain limit is an operator setting

`runs.maxWritesPerChain` MUST accept a positive integer, `null`, or a whole-value interpolation token. Its default MUST be 100. `null` MUST disable the limit of `chat-messaging`. Zero, a negative value, and a fraction MUST fail startup and name the path. A changed value MUST apply to the next write and MUST need no data change.

#### Scenario: The default applies

- **WHEN** the configuration does not set `runs.maxWritesPerChain`
- **THEN** the limit is 100

#### Scenario: Zero does not mean unlimited

- **WHEN** the configuration sets `runs.maxWritesPerChain` to `0`
- **THEN** startup fails and names `runs.maxWritesPerChain`

#### Scenario: Null disables the limit

- **WHEN** the configuration sets `runs.maxWritesPerChain` to `null`
- **THEN** Stead refuses no Chat write for the count of its write chain

#### Scenario: A lower limit applies to a write chain that is over it

- **WHEN** the operator lowers the limit to 10, and a Run on a write chain with the count 40 calls `write` with a Chat locator
- **THEN** the call returns `rate_limited`
