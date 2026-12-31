# scheduled-runs

## ADDED Requirements

### Requirement: A schedule belongs to one Chat

A schedule MUST hold a title, an instruction, a time rule, and a time zone. It MUST belong to one Chat and to
the owner of that Chat. A title MUST have 1 to 80 characters, and an instruction MUST have 1 to 4,000. Each
schedule MUST have a number that is unique in its Chat and that no later schedule of that Chat takes.

#### Scenario: A number is not used again

- **WHEN** schedule 1 of a Chat is removed, and the Chat gets another schedule
- **THEN** that schedule has the number 2

### Requirement: The schedule tool makes a schedule in its own Chat

The tool `schedule` MUST accept `title`, `prompt`, an optional `timeZone`, and exactly one of `at` and `cron`.
It MUST make the schedule in the Chat of its Run. The result MUST name the number, the next time with its
offset and zone, and each other schedule of the Chat. A refused call MUST have no effect.

#### Scenario: A weekday report

- **WHEN** a Run calls `schedule` with the cron expression `0 8 * * 1-5` and the zone `Europe/Madrid`
- **THEN** the result names schedule 1 and the next weekday at 08:00 with the offset of Madrid on that day

#### Scenario: Two time rules

- **WHEN** a Run calls `schedule` with `at` and `cron`
- **THEN** the call fails with `invalid_time`, and the Chat gets no schedule

### Requirement: The time rule is one instant or a cron expression

`at` MUST be a local date and time without an offset, in the future, and at most 366 days away. `cron` MUST have
exactly five fields of numbers, names, `*`, `,`, `-`, and `/`. Both MUST be read in `timeZone`, an IANA zone. Without `timeZone`, Stead MUST use the zone
of the installation. A zone that does not exist MUST fail with `invalid_time_zone`, and each other fault in a
time with `invalid_time`.

#### Scenario: The zone of the installation

- **WHEN** the installation is in `Europe/Madrid`, and a Run calls `schedule` with `at` and no zone
- **THEN** the schedule is due at that local time in Madrid

#### Scenario: A time in the past

- **WHEN** a Run calls `schedule` with an `at` of yesterday
- **THEN** the call fails with `invalid_time`

#### Scenario: A cron expression that is not one

- **WHEN** a Run calls `schedule` with an empty expression, `@daily`, a sixth field, or `0 8 30 2 *`
- **THEN** the call fails with `invalid_time`

### Requirement: A clock change does not lose or double a time

A clock change here is one of an hour. A cron time
that it skips MUST fire at the next valid local time. A cron time with a fixed hour that it repeats MUST fire
one time, also when the first of the two waited for the Chat. An `at` that a clock change skips MUST fail with
`invalid_time`. An `at` that it repeats MUST mean the first of the two.

#### Scenario: The hour that spring skips

- **WHEN** a schedule has `30 2 * * *` in `Europe/Berlin`, and the clock goes from 02:00 to 03:00
- **THEN** the schedule fires one time on that day, at 03:30

#### Scenario: The hour that autumn repeats

- **WHEN** a schedule has `30 2 * * *` in `Europe/Berlin`, and the clock goes back from 03:00 to 02:00
- **THEN** the schedule fires one time on that day

### Requirement: Schedules have limits

Two times of one cron expression MUST be at least 15 minutes apart. Stead MUST refuse a closer one with
`too_frequent`. A Chat MUST have at most 10 schedules and an owner at most 50, paused ones included. A call
above a limit MUST fail with `limit`. Two calls at the same time MUST NOT exceed a limit, also from two Chats.

#### Scenario: Every five minutes

- **WHEN** a Run calls `schedule` with `*/5 * * * *`
- **THEN** the call fails with `too_frequent`

#### Scenario: The eleventh schedule

- **WHEN** a Chat has 10 schedules, and a Run calls `schedule`
- **THEN** the call fails with `limit`

### Requirement: Only a Run of the owner makes a schedule

`schedule` MUST succeed only in a Run that the owner started with a send or a follow-up, or in a live Run that an
owner message reached. The origin of the Run MUST NOT count. A command such as `/compact` is no such message. In
each other Run it MUST fail with `not_allowed`. It MUST fail with `archived` when the Chat is archived. The tools
`schedule` and `unschedule` MUST have the classification `read_only`, as `monitor` and `link` do. The general
rules for tool permissions MUST apply to both. Neither MUST need a Machine.

#### Scenario: A scheduled Run tries to make a schedule

- **WHEN** a Run with the origin `schedule` calls `schedule`, and no owner message reached that Run
- **THEN** the call fails with `not_allowed`

#### Scenario: A message of another Chat asks for a schedule

- **WHEN** a Run with the origin `agent` calls `schedule`, and no owner message reached that Run
- **THEN** the call fails with `not_allowed`

#### Scenario: A monitor wakes the Chat

- **WHEN** a monitor starts a Run with the origin `owner`, and that Run calls `schedule`
- **THEN** the call fails with `not_allowed`

#### Scenario: A schedule from a read-only Run

- **WHEN** a `read-only` Run of the owner calls `schedule`, and the schedule fires while `read-only` is the last mode the owner accepted
- **THEN** the call succeeds, and the scheduled Run has the mode `read-only`

#### Scenario: The owner moves a schedule while it runs

- **WHEN** a scheduled Run is live, and the owner steers it with "do this at 9 from now on"
- **THEN** `unschedule` and `schedule` both succeed in that Run

### Requirement: A repeated call makes no second schedule

When the Chat already has a schedule with the same title, instruction, time rule, and zone, `schedule` MUST
succeed, name that schedule, and make none. This MUST be the retry policy of `schedule`. A repeated
`unschedule` of a removed schedule MUST fail with `not_found` and change nothing.

#### Scenario: A worker restarts after the call

- **WHEN** a worker stops after `schedule` committed, and the Run makes the same call again
- **THEN** the Chat has one such schedule

### Requirement: The unschedule tool removes a schedule of its own Chat

The tool `unschedule` MUST accept `id`, the number of a schedule, and remove that schedule of the Chat of its
Run. Each origin MUST be able to use it. The result MUST name each schedule that remains. An unknown number
MUST fail with `not_found`, and that result MUST also name each schedule of the Chat. A removed schedule MUST
start no Run after that.

#### Scenario: A schedule that did its work

- **WHEN** a scheduled Run finds that the release is out, and it calls `unschedule` with the number of its schedule
- **THEN** that schedule starts no later Run

#### Scenario: The model does not know the number

- **WHEN** a Run calls `unschedule` with a number that the Chat does not have
- **THEN** the call fails with `not_found`, and the result lists the number, title, and next time of each schedule of the Chat

### Requirement: A due schedule starts a Run in its Chat

Stead MUST look for due schedules each minute. When one is due and its Chat has no Run that is not terminal,
Stead MUST start one Run in that Chat. The Run MUST use the current model selection of the Chat and have the
origin `schedule`. Stead MUST commit the host message, the Run, its first queue job, and the next time of the
schedule in one transaction. An `at` schedule MUST be removed in that transaction. A pending job notice of the
Chat MUST go with that Run.

#### Scenario: A report on time

- **WHEN** a weekday schedule is due at 08:00 and its Chat is idle
- **THEN** the Chat gets one Run by 08:02, and the next time of the schedule is the next weekday at 08:00

#### Scenario: A reminder

- **WHEN** an `at` schedule is due and its Chat is idle
- **THEN** the Chat gets one Run, and the Chat no longer has that schedule

#### Scenario: A process stops

- **WHEN** a process stops while it starts a scheduled Run
- **THEN** the Chat gets that Run one time

#### Scenario: Two workers find the same schedule

- **WHEN** two workers look for due schedules at the same time
- **THEN** the Chat gets one Run

#### Scenario: The scheduled Run stops its own host

- **WHEN** a scheduled Run runs a command that restarts Stead
- **THEN** the schedule does not fire again before its next time

### Requirement: A due schedule is not lost with the queue

Stead MUST find a due schedule from its stored next time alone. A lost queue job, a restore of the application
tables without the queue, or a failed attempt MUST NOT stop a schedule. When the lookup is not provisioned,
Stead MUST log it at each start of a worker. A fault in one schedule, or a Chat that is
locked, MUST NOT hold back another.

#### Scenario: The queue is empty after a restore

- **WHEN** an operator restores the application tables and starts Stead with an empty queue
- **THEN** each due schedule fires within two minutes

#### Scenario: One schedule fails to start

- **WHEN** the start of one due schedule throws an error
- **THEN** each other due schedule starts, and Stead tries the first one again at the next look

### Requirement: A due schedule waits for the Chat

While a Run of the Chat is not terminal, a due schedule MUST start nothing and MUST stay due. Stead MUST start
it at the first look that finds the Chat free. Times that pass while it is due MUST NOT add a Run. Two due
schedules of one Chat MUST NOT start at the same time.

#### Scenario: The owner works in the Chat

- **WHEN** a schedule is due at 08:00, a Run of the owner is live until 08:20, and the Chat is then free
- **THEN** the live Run gets nothing from the schedule, and the scheduled Run starts by 08:22

#### Scenario: A Run that takes longer than its interval

- **WHEN** a schedule is due each 15 minutes, and its Run takes 40 minutes
- **THEN** one Run starts after it, not two

#### Scenario: Two schedules at 08:00

- **WHEN** two schedules of one Chat are due at 08:00
- **THEN** one Run starts, and the other one starts after that Run ends

### Requirement: Missed times fire one time

After a stop of the installation, a schedule that became due during the stop MUST fire one time. The context
item MUST name the planned time, so the model can tell that it is late. The next time MUST be the first one
in the future.

#### Scenario: Three days without power

- **WHEN** Stead is stopped from Friday to Monday, and a daily schedule missed three times
- **THEN** one Run starts on Monday, and its context item names the time on Friday that was missed first

### Requirement: The authority of a scheduled Run has a ceiling

The ceiling of a scheduled Run MUST be the lower of `default` and the owner-accepted mode of the Chat. The Run
MUST take the highest enabled mode that is not above it. It MUST NOT change the owner-accepted mode. The permission groups that are
in force when the Run executes MUST apply. A schedule MUST NOT store a mode or a grant.

#### Scenario: The schedule was made in a bypass Run

- **WHEN** the owner last accepted `bypass` in a Chat, and a schedule of that Chat fires
- **THEN** the Run has the mode `default`

#### Scenario: The owner later chooses read-only

- **WHEN** a schedule exists, and the owner then sends in that Chat with `read-only`
- **THEN** the next scheduled Run has the mode `read-only`

#### Scenario: The operator rejects a tool later

- **WHEN** the operator rejects `bash` after a schedule was made
- **THEN** a `bash` call of its next Run is rejected

### Requirement: A scheduled Run uses no owner Credential

A scheduled Run MUST NOT use an owner grant or an owner header value, as `mcp-oauth` requires for a new
origin. Servers of the operator MUST stay available to it. A server that a Run of the
owner connected with an owner grant MUST NOT stay available to a scheduled Run that follows it.

#### Scenario: An owner-declared server

- **WHEN** an owner declared an MCP server with OAuth, and a schedule of theirs fires
- **THEN** the Run offers no tool of that server, and no request leaves with the grant

#### Scenario: A Workspace server that the owner just used

- **WHEN** a Run of the owner uses a Workspace server with an owner grant, and a schedule of that Chat fires a minute later
- **THEN** the scheduled Run offers no tool of that server, and no request leaves with the grant
- **AND** the next Run of the owner can use that server again

### Requirement: A scheduled Run starts no Run of another origin

In a Run with the origin `schedule`, three calls MUST fail with `not_allowed` and have no effect. They are
`monitor`, `bash` with a monitor, and `write` on a Chat locator. This MUST hold in each permission mode, and also
after an owner message reached the Run. A background job of such a Run stays allowed, because its job-notice Run
has the origin `schedule` too.

#### Scenario: A scheduled Run writes to another Chat

- **WHEN** a scheduled Run calls `write` on the locator of another Chat of the owner
- **THEN** the call fails with `not_allowed`, and that Chat gets no message

#### Scenario: A scheduled Run arms a monitor

- **WHEN** a scheduled Run calls `monitor` on a pull request
- **THEN** the call fails with `not_allowed`, and the Chat has no new monitor

#### Scenario: A job of a scheduled Run

- **WHEN** a scheduled Run starts a background job, and the job settles later
- **THEN** the job-notice Run has the origin `schedule`, and the same three calls fail in it

### Requirement: The model gets the instruction as a context item

The host message that starts a scheduled Run MUST hold one context item with the producer `schedule` and the
form `notice`. It MUST name the number, the title, and the instruction. It MUST name the planned time and the next time, each
with its offset and zone, or that there is no next time. It MUST say that the owner asked for it earlier in this
Chat and can be absent now. It MUST state
its precedence, as `context-injection` requires for text that Stead did not author. Stead MUST neutralize
reserved context delimiters in the title and in the instruction.

#### Scenario: The model reads why it runs

- **WHEN** schedule 2 with the title `Pull requests` fires
- **THEN** the first model request of the Run holds that item, and the transcript shows `Pull requests` as the start of the turn

#### Scenario: A follow-up keeps the instruction

- **WHEN** a scheduled Run fails, and the owner chooses Regenerate
- **THEN** the model gets the same item

### Requirement: A failure does not stop a schedule

A scheduled Run that ends `failed`, `expired`, or `cancelled` MUST NOT pause or remove its schedule. No Run can start when the Chat
has no owner-accepted mode, no enabled mode, or no usable model. The schedule MUST then stay due and try again
each 15 minutes. The owner MUST see that
reason until a look finds a mode and a model.

#### Scenario: The provider is down

- **WHEN** the scheduled Run of Monday fails because the provider is unreachable
- **THEN** the schedule fires on Tuesday

#### Scenario: The model is gone

- **WHEN** a schedule is due, and the operator removed the model of its Chat
- **THEN** no Run starts, the owner sees that no model is available, and the schedule fires after the owner chooses another model

### Requirement: An archived Chat pauses its schedules

When a schedule is due and its Chat is archived, Stead MUST pause the schedule and start nothing. An unarchive
MUST NOT resume it.

#### Scenario: Archive and unarchive

- **WHEN** a schedule becomes due in an archived Chat, and the owner unarchives the Chat a week later
- **THEN** the schedule is paused, and it fires only after the owner resumes it

### Requirement: The owner manages schedules

The owner MUST be able to list, pause, resume, and delete each of their schedules. Session details MUST show
those of its Chat, and Settings MUST show those of all Chats. Each entry MUST show the title, the time rule in words or as its
expression, the zone, the next time, and the instruction. A paused schedule MUST start nothing. A resume MUST
compute the first planned time after now. An `at` schedule whose time passed during a pause MUST be due at
once after a resume. A resume in an archived Chat MUST fail with `archived`. A pause and a delete there MUST
succeed. An active entry whose next time passed MUST say since when it is due. A paused one MUST say when it was due.

#### Scenario: Pause over a holiday

- **WHEN** the owner pauses a daily schedule for two weeks and then resumes it
- **THEN** no Run starts for the days of the pause, and the next one starts at its next time

#### Scenario: Find every schedule

- **WHEN** an owner has schedules in three Chats and opens Settings
- **THEN** the page lists all of them, each with a link to its Chat

### Requirement: Schedules stay with their owner and their Chat

Schedules MUST be under forced row-level security for their owner. Another user MUST NOT list or change one,
and MUST get `not_found`. A fork and a public share MUST NOT copy or show a
schedule. A shared fork and a public share MUST NOT show its context item. A deleted Chat MUST take its schedules with it.
Logs MUST NOT hold a title or an instruction.

#### Scenario: Another owner

- **WHEN** owner B sends a pause for a schedule of owner A
- **THEN** the API answers 404, and the schedule does not change

#### Scenario: A deleted Chat

- **WHEN** a Chat with a due schedule is deleted
- **THEN** no Run starts, also when a worker found the schedule before the delete
