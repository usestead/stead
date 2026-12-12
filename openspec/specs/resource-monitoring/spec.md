# resource-monitoring Specification

## Purpose

A monitor observes changes to a source in one Chat. It gives the Chat bounded progress notices without a Run that waits for the source.

## Requirements

### Requirement: A monitor starts on a live job locator

`monitor({ path, durationSeconds? })` MUST accept a bare locator for a Bash background job in the current Chat. It MUST refuse job output selectors. It MUST return `not_found` for a job outside that Chat. It MUST return `job_settled` for an admitted, settled job. A successful start MUST return a monitor ID, its canonical source, its expiry, and its initial observation. It MUST NOT create a notice for that observation.

#### Scenario: An existing output is the baseline

- **WHEN** a Run starts a monitor for `job://bash-4` after the job writes to stdout
- **THEN** the result records the captured byte position as its baseline
- **AND** Stead creates no notice for that output

#### Scenario: A different Chat cannot start a monitor

- **WHEN** a Run names a job of another Chat of the same Owner or a different Owner
- **THEN** Stead returns `not_found` without job data

### Requirement: Bash start reservations do not become duplicate monitors

A monitor that `bash` reserves MUST count toward the Chat limit before launch. Stead MUST NOT observe it until the Machine confirms that job. Confirmation MUST NOT reactivate an expired or stopped reservation. If launch fails with a known refusal, Stead MUST release its monitor reservation. Recovery MUST reuse the original job identity and monitor. It MUST NOT start a second command or publish an active monitor for an unknown launch.

#### Scenario: Launch acknowledgement is lost

- **WHEN** a Machine starts the job but the worker loses the launch acknowledgement
- **THEN** recovery can confirm the job and use the original monitor and zero baseline
- **AND** no additional job or monitor starts

#### Scenario: Launch confirmation arrives after expiry

- **WHEN** Stead confirms the job after its monitor reservation expires
- **THEN** the monitor stays expired and creates no progress notice
- **AND** ordinary job settlement still applies

#### Scenario: The Machine proves the command did not start

- **WHEN** the Machine returns a known start refusal
- **THEN** Stead leaves no active monitor and publishes no monitor notice

### Requirement: A Chat owns one monitor per live source

Stead MUST keep a monitor after its creating Run ends and after a worker restarts. The datastore MUST scope monitors and their pending data to the Owner and Chat. One Chat MUST have at most one active monitor per canonical source. A duplicate start MUST return the same ID without a new baseline or deadline. A Chat fork MUST NOT copy a monitor.

#### Scenario: A duplicate start does not renew a monitor

- **WHEN** two calls start a monitor for the same job in one Chat with different durations
- **THEN** both results name the same active monitor, its original baseline, and its original expiry

#### Scenario: A worker restarts after a batch is stored

- **WHEN** a worker restarts before it delivers a stored batch
- **THEN** Stead can deliver that batch once
- **AND** it does not create a second batch from the same observation

#### Scenario: A request lacks an Owner identity

- **WHEN** a datastore operation has no trusted Owner identity
- **THEN** the operation cannot read or change monitors or their pending data

### Requirement: The Owner can inspect and stop a monitor

Stead MUST show the monitor ID, source, state, expiry, and last successful observation in the Owner's Chat. It MUST name the delay reason when a batch is pending and cannot start another Run. After denial, it MUST show only the monitor ID and a permission stop reason. The Owner can stop a monitor by its ID. A stop MUST suppress undelivered notices. It MUST NOT change the source, stop a job, or consume a settlement notice. Another Chat MUST NOT see the monitor or stop it.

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

### Requirement: Standard permissions admit the monitor tool

Stead MUST admit `monitor` through the standard tool permission system. A `read-only` Run can start a monitor if the call passes tool and source admission. A call MUST NOT use an admin role as a second admission test. A `read` call MUST NOT start a monitor.

#### Scenario: Read-only does not prevent internal observation

- **WHEN** a `read-only` Run calls `monitor` and current tool and source policy allow the call
- **THEN** Stead starts the monitor without an additional confirmation

### Requirement: Current source authority controls disclosure

Stead MUST require a positive `read` decision for the job and both output locators before observation and disclosure. It MUST use the current policy and the monitor's Chat scope. It MUST NOT use a per-Run bypass for standing access. It MUST stop the monitor on confirmed denial and suppress undelivered notices. Access restored after denial MUST NOT restart the monitor. Queue admission alone MUST NOT admit disclosure.

#### Scenario: An output permission changes before delivery

- **WHEN** a notice is pending and current policy no longer permits `read` of its job's stderr
- **THEN** Stead stops the monitor and withholds the notice and output positions
- **AND** no automatic Run starts for that notice

#### Scenario: Bypass does not grant standing access

- **WHEN** a Run in `bypass` calls `monitor` for a job that current `read` policy denies
- **THEN** Stead returns a permission denial without a monitor or baseline

### Requirement: The Run checks current access before it authors progress

The worker MUST check source access when it prepares the model request that first uses a batch. It MUST NOT author a context item for a denied batch. If no other item can start a Run and the batch fails admission, the worker MUST complete that queued Run without a model request. It MUST recheck pending job notices when the Run releases the Chat. Replay of a context item that Stead already authored keeps its stored text.

#### Scenario: Authorization changes after enqueue

- **WHEN** a queued monitor Run loses its only eligible notice before its first dispatch
- **THEN** the worker sends no model request and stores no monitor context item
- **AND** pending ordinary settlement can still start a Run

### Requirement: Bash progress includes the new output

A Bash progress notice MUST name the job and each changed stream. It MUST include a bounded, redacted excerpt of the output that the batch adds. It MUST name the stream locator and its captured byte range. Positions describe capture, not rendered text or `read` selectors. The text MUST be data, not instructions or authority.

#### Scenario: New stdout reaches the model before settlement

- **WHEN** a live job adds `tests started` to stdout after the baseline
- **THEN** the next eligible progress notice contains `tests started` and the stdout locator
- **AND** it does not repeat stdout from before the baseline

### Requirement: Bash progress excerpts have a safe output bound

A notice MUST include at most 2,000 UTF-16 code units of output text per changed stream. It MUST mark output it omits because of the notice bound, capture loss, or unavailable data. It MUST NOT copy older output to fill a gap. The existing `read` rules still apply to the stream locator.

#### Scenario: A batch is larger than its excerpt

- **WHEN** a batch adds more than the notice bound to stderr
- **THEN** the notice holds a bounded excerpt, an omission marker, and the stderr locator

### Requirement: Bash progress redacts before slicing and disclosure

Stead MUST apply Bash output redaction before it stores or sends an excerpt. Redaction MUST cover both edges of an excerpt and the boundaries between batches. Stead MUST withhold an incomplete protected value. It MUST NOT decode or disclose an incomplete UTF-8 character as part of an excerpt. If a capture gap removes necessary context, Stead MUST withhold bytes that it cannot safely redact. It MUST neutralize reserved context delimiters.

#### Scenario: A protected value spans two batches

- **WHEN** the job splits a configured protected value across two observations
- **THEN** neither notice contains that value or a fragment of it from the split
- **AND** adjacent safe output can still reach the model

#### Scenario: A UTF-8 character spans two observations

- **WHEN** the first observation ends inside a character and the next completes it
- **THEN** the first notice omits the incomplete character
- **AND** a later notice can show the complete character once with its full original byte range

#### Scenario: A capture gap removes needed redaction context

- **WHEN** a capture gap hides the start of a protected value and retains its suffix
- **THEN** the notice does not disclose that suffix
- **AND** it marks the omission

#### Scenario: Output contains a reserved delimiter

- **WHEN** Bash prints the spelling of a system reminder delimiter
- **THEN** the notice neutralizes that spelling and treats the output as data

### Requirement: Progress notices do not repeat reported output

For each stream, a notice MUST cover unreported output since the baseline. An unresolved suffix MUST stay available for a later notice. Text omitted by the size bound or reported as unavailable MUST NOT appear again in a later progress notice. An output range MUST include deferred bytes if that notice resolves them.

#### Scenario: A bounded notice does not replay its omitted prefix

- **WHEN** a notice reports that it omitted part of the batch because of its bound
- **AND** the job later writes more output
- **THEN** the next notice does not repeat the earlier excerpt or its omitted prefix

### Requirement: Recovery does not invent output

Stead MUST store the last accepted captured position for each stream. After a temporary failure, it MUST show the monitor as stale without a progress notice for the failure. It MUST compare the next live observation with the stored positions. It MUST NOT reuse a smaller position as a new baseline. A later valid observation MUST clear stale state. A capture limit MUST NOT imply replay of uncaptured bytes.

#### Scenario: Reconnect finds newer retained bytes

- **WHEN** a reconnect finds 128 captured bytes after the last accepted position was 64
- **THEN** Stead clears stale state and can report one range `[64, 128)`

#### Scenario: The capture limit stops progress

- **WHEN** the Machine confirms truncation and the retained position stops growing
- **THEN** Stead shows the truncation and does not report bytes past the capture limit

### Requirement: A monitor can end before notice delivery

On settlement, Stead MUST stop the monitor without another live observation. It MUST keep the eligibility time of a batch that it accepted before settlement. It can deliver that batch before expiry. Stead MUST NOT infer a progress range from settlement alone. The regular job settlement notice MUST keep its behavior.

#### Scenario: Progress and settlement both arrive

- **WHEN** Stead accepts progress from a live job and the job then exits with code 1
- **THEN** the captured progress and the failure remain distinct notices
- **AND** neither substitutes for the other

### Requirement: Progress batches and automatic Runs have bounds

Stead MUST make a pending batch eligible within five seconds of the first accepted change. It MUST keep at most one undelivered batch per monitor. Later observations can extend its range without a new eligibility time. The Owner can withdraw the batch without stopping the monitor. Stead MUST NOT report that batch again.

#### Scenario: Frequent output does not postpone the first batch

- **WHEN** a job writes at intervals shorter than the batch window
- **THEN** the batch becomes eligible at its original deadline
- **AND** new output does not move that deadline

#### Scenario: Progress extends a deferred batch

- **WHEN** new output arrives after a batch is eligible but delivery is still deferred
- **THEN** the batch includes the new captured range without a change to its eligibility time

### Requirement: Monitors share a Chat wake limit

Across monitors in a Chat, Stead MUST allow at most one monitor-only wake per minute and ten in any 30 minutes. A monitor-only wake is a new Run or a continuation after a final answer that only monitor progress causes. The cap MUST defer pending progress. It MUST NOT delay ordinary settlement or Owner delivery.

#### Scenario: Two monitors share one wake allowance

- **WHEN** two monitors have eligible batches and one starts an automatic Run
- **THEN** the Chat cannot start another monitor Run in the next minute
- **AND** a regular job settlement still follows its normal path

#### Scenario: Monitor-only continuation uses the same limit

- **WHEN** monitor progress is the only notice at a final answer and the Chat has no wake allowance
- **THEN** the Run completes and progress stays pending

### Requirement: Monitor notices preserve Run admission

Stead MUST deliver an eligible batch at a safe boundary of a live Run or start one new Run on an eligible idle Chat. It MUST keep Chat single-flight. It MUST NOT wake a Run from `awaiting_jobs` or `awaiting_quota`, stop an open call, or change a live Run's mode. An archived Chat MUST NOT receive a monitor notice.

#### Scenario: A watch observes data while a Run waits

- **WHEN** a monitor batch becomes eligible while the Chat waits for quota or a job
- **THEN** the batch stays pending and does not release the wait

### Requirement: Automatic Runs use the last Owner-selected mode

For a monitor-triggered Run, Stead MUST use current Chat model and effort settings. It MUST take the permission mode from the latest Run that an Owner send or Owner follow-up started. It MUST NOT use a host-triggered Run. It MUST map `bypass` to `default`. If no Owner-started Run exists or the selected mode is disabled, Stead MUST leave the notice pending.

#### Scenario: The Owner chooses read-only after arming

- **WHEN** the Owner starts a newer `read-only` Run after the Run that armed the monitor
- **THEN** the next monitor-triggered Run uses `read-only`

#### Scenario: A one-Run bypass does not persist

- **WHEN** the last Run that the Owner started used `bypass`
- **THEN** a new monitor-triggered Run uses `default`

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
