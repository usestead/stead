# Spec Delta

## ADDED Requirements

### Requirement: The locator selects the monitor source

`monitor({ path })` MUST select its source from the locator. A `job://` locator MUST select the Bash source. A GitHub pull request URL MUST select the GitHub source. Stead MUST return `invalid_path` for a locator that no source accepts. Every source MUST use the same monitor ID, state, expiry, and notice delivery.

#### Scenario: An unclaimed locator is refused

- **WHEN** a Run calls `monitor` with `https://example.com/status`
- **THEN** Stead returns `invalid_path`
- **AND** Stead creates no monitor

#### Scenario: Two sources share one Chat

- **WHEN** a Chat has a Bash monitor and a GitHub pull request monitor
- **THEN** the Owner sees both monitors in one list
- **AND** both count toward the same Chat limit

## MODIFIED Requirements

### Requirement: A monitor starts on a live job locator

`monitor({ path, durationSeconds? })` MUST accept a bare locator for a Bash background job in the current Chat. It MUST refuse job output selectors. It MUST return `not_found` for a job outside that Chat. It MUST return `job_settled` for an admitted, settled job. A successful start MUST return a monitor ID, its canonical source, its expiry, and its initial observation. It MUST NOT create a notice for that observation.

#### Scenario: An existing output is the baseline

- **WHEN** a Run starts a monitor for `job://bash-4` after the job writes to stdout
- **THEN** the result records the captured byte position as its baseline
- **AND** Stead creates no notice for that output

#### Scenario: A different Chat cannot start a monitor

- **WHEN** a Run names a job of another Chat of the same Owner or a different Owner
- **THEN** Stead returns `not_found` without job data

### Requirement: The Owner can inspect and stop a monitor

Stead MUST show the monitor ID, source, state, expiry, and last successful observation in the Owner's Chat. It MUST name the delay reason when a batch is pending and cannot start another Run. After denial, it MUST show only the monitor ID and a permission stop reason. The Owner can stop a monitor by its ID. Stead MUST suppress its undelivered notices after a stop. A stop MUST NOT change its source. A stop MUST NOT stop a job or consume its settlement notice. Another Chat MUST NOT see the monitor or stop it.

#### Scenario: The Owner stops progress notices only

- **WHEN** the Owner stops a monitor before its next batch reaches a Run
- **THEN** that batch does not reach a Run
- **AND** the job continues and gives its normal settlement notice

#### Scenario: Another Owner cannot stop a monitor

- **WHEN** Owner B names a monitor ID from a Chat of Owner A
- **THEN** Stead returns `not_found`
- **AND** the monitor does not change

### Requirement: Monitor lifetime and count have limits

Each source MUST set a default duration and a maximum duration. A Bash monitor MUST use a default of 1,800 seconds and a maximum of 7,200 seconds. Stead MUST refuse a duration below 1 second or above the source maximum. It MUST refuse a new monitor when eight active monitors of any source exist in that Chat. A monitor MUST end at expiry, or sooner on stop, archive, confirmed denial, or source settlement. Stead MUST NOT extend its expiry. Expiry MUST suppress its undelivered notices.

#### Scenario: Expiry does not stop or renew the source

- **WHEN** a monitor expires while its job is active
- **THEN** Stead stops its observations and suppresses its undelivered notices
- **AND** the job stays active

#### Scenario: A Bash duration above its maximum is refused

- **WHEN** a Run starts a monitor for `job://bash-4` with `durationSeconds` 7,201
- **THEN** Stead returns `invalid_duration`
- **AND** Stead creates no monitor
