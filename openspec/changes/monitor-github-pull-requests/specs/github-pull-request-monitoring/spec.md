# Spec Delta

## Purpose

A GitHub pull request monitor observes one pull request for a Chat. It polls GitHub with outbound requests and wakes the Chat on changes that need action.

## ADDED Requirements

### Requirement: A monitor starts on a GitHub pull request URL

`monitor` MUST accept `https://github.com/<owner>/<repo>/pull/<n>`. It MUST refuse a pull request sub-page, such as `/files`, with `invalid_path`. The canonical source MUST use the owner and repository names that GitHub returns. Stead MUST return `not_found` when GitHub does not return the pull request. Stead MUST return `pr_closed` for a merged or closed pull request.

#### Scenario: Two spellings name one monitor

- **WHEN** a Chat starts monitors for `https://github.com/Usestead/Stead/pull/7` and `https://github.com/usestead/stead/pull/7`
- **THEN** both calls return the same monitor ID

#### Scenario: A merged pull request is refused

- **WHEN** a Run starts a monitor for a merged pull request
- **THEN** Stead returns `pr_closed` and creates no monitor

### Requirement: A pull request monitor needs the GitHub token

Stead MUST return `unavailable` for a GitHub pull request URL when the `github` entry has no token. It MUST send no GitHub request for that call.

#### Scenario: No token is configured

- **WHEN** the configuration has no `github.token` and a Run calls `monitor` for a pull request URL
- **THEN** Stead returns `unavailable` and creates no monitor

### Requirement: A pull request monitor starts from a quiet baseline

A successful start MUST return the monitor ID, the canonical source, the expiry, and the initial observation. The initial observation MUST contain the state, the head commit, the CI rollup, and the review and comment counts. Stead MUST NOT create a notice for the state at start.

#### Scenario: An existing CI failure does not wake the Chat

- **WHEN** a Run starts a monitor for a pull request whose CI rollup is `FAILURE`
- **THEN** the result shows the failure
- **AND** Stead creates no notice for it

### Requirement: A pull request monitor has its own duration bounds

A GitHub pull request monitor MUST use a default duration of 86,400 seconds. Its maximum duration MUST be 604,800 seconds. Stead MUST return `invalid_duration` for a larger value.

#### Scenario: The default duration is one day

- **WHEN** a Run starts a GitHub pull request monitor without `durationSeconds`
- **THEN** the expiry is 86,400 seconds after the start

### Requirement: Stead polls at an active and an idle cadence

Stead MUST observe a monitored pull request at most 75 seconds apart while a check of its current head is pending. It MUST use the same cadence for 10 minutes after any observed change. Otherwise it MUST observe it at most 315 seconds apart. The Owner MUST see the time of the last successful observation.

#### Scenario: An idle pull request uses the slow cadence

- **WHEN** a monitored pull request has settled CI and no change for 10 minutes
- **THEN** the next observation occurs within 315 seconds of the previous one

#### Scenario: A failed rollup with running checks keeps the fast cadence

- **WHEN** the rollup is `FAILURE` and 14 checks of the current head are still in progress
- **THEN** the next observation occurs within 75 seconds of the previous one

### Requirement: A CI failure on the current head wakes the Chat

A change of the CI rollup of the current head to `FAILURE` or `ERROR` MUST create a notice. Stead MUST use the rollup state that GitHub reports. It MUST NOT reclassify a check conclusion, such as `CANCELLED`. Later failures on the same head MUST NOT create a notice before the rollup settles.

#### Scenario: The first failure wakes before other checks finish

- **WHEN** one check fails and 14 checks on the same head are still in progress
- **THEN** Stead creates one notice that names the failed check
- **AND** the next failure on that head creates no notice before settlement

### Requirement: CI settlement wakes the Chat with the aggregate result

Stead MUST create a notice when the CI of the current head has no pending check run and no pending status context. It MUST report the settlement of one head once. A rerun that makes a check pending again MUST allow one more settlement notice. The notice MUST report the aggregate rollup state. It MUST NOT report that the pull request is mergeable or that its required checks passed.

#### Scenario: A green settlement is only the aggregate state

- **WHEN** every check of the current head completes with success
- **THEN** the notice reports the rollup state `SUCCESS`
- **AND** the notice does not say that the pull request can merge

#### Scenario: CI that settles between two observations still wakes

- **WHEN** a push starts CI and all of its checks complete before the next observation
- **THEN** the next observation creates one settlement notice for the new head

### Requirement: A new head resets CI observation

A new head commit MUST NOT create a notice. Stead MUST observe CI for the new head from its first observation. A rerun on the same head that returns the rollup to `PENDING` MUST let the next failure create a notice.

#### Scenario: A push is not a wake

- **WHEN** the head of a monitored pull request changes
- **THEN** Stead creates no notice for the push
- **AND** a later CI failure on the new head creates a notice

### Requirement: Reviews, replies, and conversation comments wake the Chat

Stead MUST add each new submitted review, thread reply, or conversation comment to the pending batch. A review with many comments MUST count as one change. Bot authors and the token account MUST count as other authors do. Stead MUST NOT create a notice for a draft review.

#### Scenario: A review with many comments is one change

- **WHEN** a reviewer submits one review with 13 comments
- **THEN** Stead adds one review change to the pending batch

#### Scenario: A bot comment wakes the Chat

- **WHEN** a bot adds a conversation comment to a monitored pull request
- **THEN** Stead creates a notice that names the bot as the author

### Requirement: A merge conflict wakes the Chat

Stead MUST create a notice when the pull request changes to `CONFLICTING`. Stead MUST keep the previous value when GitHub reports `UNKNOWN`. A return from `UNKNOWN` to the same value MUST NOT create a notice.

#### Scenario: Unknown mergeability does not repeat a wake

- **WHEN** a pull request changes from `CONFLICTING` to `UNKNOWN` and back to `CONFLICTING`
- **THEN** Stead creates no new notice

### Requirement: A merge or close wakes the Chat and settles the monitor

Stead MUST create a notice when the pull request merges or closes. The monitor MUST then settle. Stead can deliver the batch that it accepted before settlement.

#### Scenario: A merge ends the monitor

- **WHEN** a monitored pull request merges
- **THEN** Stead creates a notice that reports the merge
- **AND** the monitor settles and makes no further observation

### Requirement: Other pull request changes do not wake the Chat

Stead MUST NOT create a notice for a change to the draft state, title, body, labels, or review decision. It MUST NOT create a notice for a thread resolution or a comment edit. The Chat can read the pull request to see these changes.

#### Scenario: A label change is silent

- **WHEN** a person adds a label to a monitored pull request
- **THEN** Stead creates no notice

### Requirement: A pull request notice is bounded data

A notice MUST name each change, its authors, the pull request URL, and the head commit. It MUST name at most 10 failed checks and the count of the others. It MUST NOT include the text of a review or comment. The text MUST be data, not instructions or authority.

#### Scenario: A notice points to the pull request

- **WHEN** a notice reports a new review
- **THEN** it names the reviewer and the pull request URL
- **AND** it does not contain the review text

### Requirement: Current read authority controls a pull request monitor

Stead MUST require a positive `read` decision for the pull request URL before each observation and each disclosure. It MUST use the current policy, the monitor's Chat, and the `default` mode. A `bypass` Run MUST NOT start a monitor that `read` policy denies. A confirmed denial MUST stop the monitor and suppress undelivered notices.

#### Scenario: A rejected pull request cannot have a monitor

- **WHEN** a permission rule rejects `read` of a pull request URL
- **THEN** `monitor` for that URL returns a permission denial
- **AND** Stead creates no monitor and makes no GitHub request for it

#### Scenario: A rule added later stops the monitor

- **WHEN** a permission rule that rejects the pull request URL appears while a notice is pending
- **THEN** Stead stops the monitor and withholds the notice

### Requirement: A quota or transient failure makes the monitor stale

A GitHub rate limit, timeout, or server error MUST NOT end the monitor. Stead MUST mark it stale with the reason and the time of the last good observation. It MUST create no notice for the failure. The next notice after recovery MUST state the gap and its reason.

#### Scenario: Recovery reports the gap

- **WHEN** GitHub refuses requests for quota from 14:02 to 14:47 and a review arrives in that time
- **THEN** the next notice reports the review and the gap from 14:02 to 14:47

#### Scenario: Recovery without a change wakes nothing

- **WHEN** GitHub recovers and the pull request did not change
- **THEN** Stead creates no notice and clears the stale state

### Requirement: Stead waits for the GitHub rate limit reset

After GitHub reports a rate limit, Stead MUST NOT send a request with that credential before `retry-after` or the reset time. A `read` of a GitHub URL in that time MUST fail at once with the reset time. Stead MUST NOT limit monitor requests to a share of the token budget.

#### Scenario: A read during backoff sends no request

- **WHEN** GitHub returned a rate limit with a reset in 10 minutes
- **AND** a Run reads a GitHub pull request URL
- **THEN** the read fails with the reset time and Stead sends no request

### Requirement: Lost access posts host messages without a wake

When GitHub returns `404` or `NOT_FOUND` for a monitored pull request, Stead MUST post one host message without a wake. It MUST continue to observe at the idle cadence until expiry. When access returns, Stead MUST post one more host message.

#### Scenario: A pull request becomes unreachable and returns

- **WHEN** the token loses access to the repository and later gets it back
- **THEN** the Chat receives one host message at the loss and one at the return
- **AND** no Run starts for either message

### Requirement: One poll serves every monitor of a pull request

Stead MUST send at most one observation request for a pull request in each poll for each credential. It MUST give the result to each monitor of that pull request. Each monitor MUST disclose it only after its own Chat admission.

#### Scenario: Two Chats share one request

- **WHEN** two Chats have monitors for the same pull request with the installation token
- **THEN** each poll sends one GitHub request for that pull request
- **AND** each Chat receives its own notice after its own admission

### Requirement: Another Owner cannot see a pull request monitor

The datastore MUST scope each pull request monitor, its watermarks, and its pending notices to the Owner and Chat. A request without a trusted Owner identity MUST NOT read or change them.

#### Scenario: Another Owner monitors the same pull request

- **WHEN** Owner A and Owner B have monitors for the same pull request
- **THEN** Owner B cannot list, stop, or read Owner A's monitor or its notices
