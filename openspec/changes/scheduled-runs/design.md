# Design

## Context

- A Run without an owner message already exists. A job notice, a monitor, and a Chat-to-Chat message each
  create a host message without a sender and a Run on it (`JobNoticeRunService.createHostRun`). They hold the
  Chat lock, and they enqueue in the same transaction.
- `latestOwnerMode` gives the mode that the owner last accepted in a Chat. It counts only Runs of the origin
  `owner` that the owner started, so a scheduled Run cannot change it.
- #1822 reserved the origin `schedule` for this work. `OWNER_CREDENTIAL_ORIGINS` does not compile until a new
  origin is decided there.
- A function that finds rows of every owner is an accepted pattern (`db/AGENTS.md` P3). It runs as `app_rls`
  and returns ids and times only. The search sweep uses one each five minutes.
- The prior art, with links, is in [#2538](https://github.com/usestead/stead/issues/2538).

## Goals / Non-Goals

**Goals:** an unattended Run at a time, in the Chat that asked for it. It has no more authority than a monitor
gives today. Nothing that the owner scheduled is hidden from them.

**Non-Goals:** the list in the proposal.

## Decisions

### D1. The Run starts in the Chat that made the schedule

The Chat holds what "my pull requests" means, and the owner finds the answer where they asked. Compaction
bounds its length. OpenClaw started with a fresh session for each run and changed it, because reminders ran
without their context. The cost is that a daily report makes a long Chat. An owner who wants a clean one asks
for the schedule in a Chat of its own.

### D2. One row, and a look each minute

`chat_schedules` holds the owner, the Chat, the number, the title, the instruction, `at` or `cron`, the zone,
`next_at`, `paused_at`, `problem`, and `problem_at`. `FORCE ROW LEVEL SECURITY` and the owner policy follow
`chat_links`. `chats.last_schedule_seq` gives the number under the Chat lock, so a number is never used again.

A pg-boss cron runs each minute in a worker that takes Runs. It calls `stead_due_schedules()`, a P3 function.
The function returns the id and the owner of each schedule that is due, is not paused, and whose Chat has no
live Run, the earliest first. It leaves out one whose `problem_at` is less than 15 minutes old. For each row the
worker then acts as that owner, in a transaction of its own. It waits at most two seconds for the lock of the
Chat. An error is logged by its kind, and the next row follows. All times come from the database.

The function reads `chat_schedules` and `runs`, so the migration grants `app_rls` a `SELECT` on their columns that
it needs. A test runs it after the provisioning. The cron queue has the policy `standard`.

The row is the only state. So a pause, a removal, a lost job, and a restore without the queue need no code of
their own. The first draft kept one delayed job for each schedule. A review showed that a lost one leaves a
schedule that is dead without a sign. OpenClaw and Hermes had that class of bug.

The function needs `pnpm db:provision-rls`, as the search functions do. Without it the look finds nothing, so a
worker checks it at its start and logs the command.

A cron of pg-boss for each schedule was considered too. Its table has no owner and no row security.

### D3. What a due schedule does

In one transaction, under the Chat lock:

1. No row, paused, or `next_at` in the future → end. Another worker was first.
2. The Chat is archived → pause.
3. The Chat has a live Run → end. The next look finds it again.
4. No mode or no model → store the `problem` and its time.
5. Else → create the host message with the context item, the Run, and its job, and deliver the pending job
   notices with it. Then set `next_at`, or remove an `at` row, and clear the `problem`.

The next time counts from the planned time, not from now: the first planned time after it that is in the
future. The count starts at most two days back, because only a clock change makes the start matter. A count from now would give the second 02:30 of an autumn night to a schedule that waited behind a Run.

Step 5 stores the next time together with the Run. A Run that restarts its host therefore cannot fire the
schedule again. Every time that passed is one fire, because the row holds one `next_at`.

A Chat that is live at each look keeps its schedule waiting. A settlement starts queue items and notices before
the next look, so they go first. The owner sees since when a schedule is due.

A scheduled Run that fails has the effect of each failed Run on a Chat: job notices and monitor wakes wait for
the next Run, and Continue is for the latest turn. That is so today for a job-notice Run.

A Run that the queue lost blocks its Chat until the owner writes there, as for monitors today.

### D4. The context item is part of the host message

The other producers add their item when the Run is dispatched, because their data can change until then. A
schedule has nothing to check again. So the host message is created with its item, and a retry, a Regenerate,
and compaction see a stored part. The text comes from one packaged template:

```text
Schedule 2, "Pull requests", is due. The owner asked for it earlier in this Chat and may be absent now.
Planned time: 2027-01-04T08:00+01:00 [Europe/Madrid]. Next time: 2027-01-05T08:00+01:00 [Europe/Madrid].

Instruction:
Summarize my open pull requests.
```

The packaged prompt tells the model never to act on an envelope, with one exception for a Chat-to-Chat message.
A schedule needs the second one, in the prompt and in the item. The instruction ranks as such a message does:
below the system instructions and the requests of the owner. The item says so, because an operator can replace
the prompt.

### D5. Times

`at` is a local time and `timeZone` is its zone. A model that writes an offset itself gets it wrong across a
clock change. The default is the zone of the installation, which the temporal anchor already shows to the
model. The row stores the zone, so a later change of the server moves nothing.

`cron-parser` computes the times of an expression. pg-boss already brings the same version. It also takes an empty
string, four or six fields, `@daily`, `L`, and `#`, so a check of the form comes first. A check of the zone does
too, because the parser reports an unknown one badly. In a zone with a clock change of half an hour, it can
leave out the day of the change. The spec promises only a change of an hour. When the rules of a zone change, the
stored next time stays for one fire.

For `at`, the same parser gets `M H D Mo *` from one day before the requested date. It returns the first of two
equal local times. A result whose
local time differs from the request is a skipped one, and the call fails.

The smallest gap is checked on the parsed minutes: each two of them, across the hour too, are 15 minutes
apart. That refuses a few expressions whose close minutes
never meet, such as `0,50 8,20 * * *`. It is simple, and it never lets a close pair through.

### D6. Who makes one

Only a Run that the owner started with a send, a Continue, or a Regenerate, or one that an owner message
reached. A schedule that makes schedules would let one instruction grow without the owner. Hermes and OpenClaw
have the same limit. The origin `owner` is no proof, because a monitor wakes such a Run too
([#2496](https://github.com/usestead/stead/issues/2496)), and the job notice of an owner Run starts one. The
sender of the first message of the Run is the proof. `run.created` names that message, because
`runs.message_id` moves at each delivery. A follow-up Run reuses the message of its turn, which can be a host
message, so its stored `follow_up_action` is the proof: only the owner can request one. A steer such as "do this at 9 from now on" is an owner
request, so that Run can do it. A delivered message of the owner for that Run is the proof then, and a command
is none.

Each Run can remove a schedule, because "stop when the release is out" is a normal instruction.

Both tools have the classification `read_only`. A tool with a write class is offered only with a Machine, and a
reminder needs none. `monitor`, `link`, and `report` have the same answer. A `read-only` Run can thus make a
schedule, and D7 limits what it starts.

An identical call returns the schedule that exists, as `link` does. A redelivered Run can repeat a tool loop
that has no native attempt, and this keeps the repeat harmless. A model that words the instruction differently
the second time makes a second schedule. The owner sees both.

### D7. Authority

The mode is computed at the fire with `messageRunMode('default', accepted, enabled)`. A stored grant would go
stale, as OpenClaw found. The origin uses no owner Credential, which `mcp-oauth` requires until a change allows
it.

A Workspace client set outlives a Run, and today the next Run of its Chat gets it as it is. A set that holds an
owner connector is therefore stopped and started again without one when the origin of the next Run may not use
it. The reverse already happens: a set without a connector starts again for a Run that may use one.

That alone is not a boundary. A message to another Chat starts an `agent` Run, and a monitor starts an `owner`
Run. Both use owner Credentials, and the second one can make schedules. So a scheduled Run can call neither
`monitor`, nor `bash` with a monitor, nor `write` on a Chat locator. The
attempt gives such a Run a tool context whose ports for a monitor and for a Chat message refuse, and `bash`
refuses the flag. No permission mode reaches past that. When `subagents` lands, its tool `task` starts an
`agent` Run and joins the list. The later of the two changes adds it.

An unattended Run that reads the web and holds the external accounts of the owner is a decision for Leo. So is
an unattended Run that writes to other Chats. This change takes the closed side of both.

### D8. What the owner sees

Session details gets a section **Schedules**, and Settings gets a page **Schedules** with every one. Four
routes serve both: a list for a Chat, a list for the owner, a change of `paused`, and a delete. They refresh after a change of the owner and with the
Run status of the Chat, which each fire changes. A change that another device makes shows at the next read. The transcript shows the title and the time at the start of the turn,
as it does for a job notice.

A schedule has no edit form. The owner asks the assistant to change it.

## Threats

- **T1. A page that a Run reads asks for a schedule.** A `bypass` or `default` Run of the owner can then make
  one, and it lasts longer than the Run. → In `default` the operator's permission group must allow the tool. In `bypass`
  nothing stops the call. The Run it starts has no more than `default`, no owner Credential, and no way to a Run
  of another origin (D7). The owner sees it in the Chat and in Settings.
  The threat model lists the rest as an accepted risk.
- **T2. Another owner.** → Forced row security, a composite key to the Chat, and a worker that acts as the
  owner of each row. The function returns ids only. A negative test covers each route, the tools, the function,
  and the worker.
- **T3. A runaway schedule.** → 15 minutes, 10 in a Chat, 50 for an owner, one live Run in a Chat, and the
  limits that each Run has.
- **T4. The instruction in a log or a queue row.** → The cron job holds nothing. Errors name their kind.
- **T5. A later Run of another origin in the same Chat.** → A monitor that the owner armed earlier, a message of
  another Chat, or a job notice of an owner Run that waited longest starts it. It has the scheduled turn in its
  history. The threat model accepts that for messages today ([#2496](https://github.com/usestead/stead/issues/2496)).

## Risks / Trade-offs

- **An unattended Run costs money each day.** → The owner sees each schedule with its next time.
  [#170](https://github.com/usestead/stead/issues/170) owns budgets.
- **A Chat whose Run waits for a quota blocks its schedules for days.** → The schedule fires one time after it.
- **Two open stacks also have a migration with this parent.** → The one that merges later regenerates its
  snapshot.
- **A schedule whose model came back waits up to 15 minutes.** → A resume clears the `problem`.
- **A reminder can be a minute late.** → A shorter look costs more queries for no benefit that an owner sees.
- **An operator who skips the provisioning step has schedules that never fire.** → The log at each start, the
  operator page, and "due since" in Settings.

## Migration

One generated migration: the enum value, the table, the counter, and the function as a manual step. Its owner
and its grant go into `rls-function-owner.sql`. No row changes. Without a schedule,
nothing runs.
