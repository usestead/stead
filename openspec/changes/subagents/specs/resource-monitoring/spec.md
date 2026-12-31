## MODIFIED Requirements

### Requirement: Automatic Runs use the last Owner-selected mode

For a monitor-triggered Run, Stead MUST use current Chat model and effort settings. It MUST take the permission mode from the latest Run that an Owner send or Owner follow-up started. It MUST NOT use a host-triggered Run. It MUST map `bypass` to `default`. For a subagent with no such Run, it MUST use the mode of the Run that created it. If a Chat has neither, or the selected mode is disabled, Stead MUST leave the notice pending.

#### Scenario: The Owner chooses read-only after arming

- **WHEN** the Owner starts a newer `read-only` Run after the Run that armed the monitor
- **THEN** the next monitor-triggered Run uses `read-only`

#### Scenario: A one-Run bypass does not persist

- **WHEN** the last Run that the Owner started used `bypass`
- **THEN** a new monitor-triggered Run uses `default`

#### Scenario: A subagent arms a monitor

- **WHEN** a subagent that a `read-only` Run created arms a monitor, and the owner has sent nothing there
- **THEN** its monitor-triggered Run uses `read-only`
