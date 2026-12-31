# Design

## Context

- A Run without an owner message already exists. A job notice, a monitor, and a Chat-to-Chat message each
  create a host message without a sender and a Run on it (`JobNoticeRunService.createHostRun`). They hold the
  Chat lock, and they enqueue in the same transaction.
- `latestOwnerMode` gives the mode that the owner last accepted in a Chat. It counts only Runs of the origin
  `owner` that the owner started, so a scheduled Run cannot change it.
- #1822 reserved the origin `schedule` for this work. `OWNER_CREDENTIAL_ORIGINS` does not compile until a new
  origin is decided there.
- pg-boss holds a delayed job until its time. A process that was stopped gets the job after its start.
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

### D2. One row, and one delayed job for its next time

`chat_schedules` holds the owner, the Chat, the number, the title, the instruction, `at` or `cron`, the zone,
`next_at`, `paused_at`, and `problem`. `FORCE ROW LEVEL SECURITY` and the owner policy follow `chat_links`.
`chats.last_schedule_seq` gives the number under the Chat lock, so a number is never used again.

Each change of `next_at` enqueues a job in its transaction, with the schedule, the owner, and that time. The
worker acts as that owner. It compares the time of the job with the row, and a job for another time does
nothing. So a pause, a removal, and a second job need no cancel. No sweep over all owners exists, which row
security would forbid.

A cron of pg-boss for each schedule was considered. Its schedule table has no owner and no row security, and
its catch-up default is to skip.

### D3. What a due job does

In one transaction, under the Chat lock:

1. No row, another `next_at`, or paused → end.
2. The Chat is archived → pause.
3. The Chat has a live Run → enqueue the same time again in 30 seconds.
4. No mode or no model → store the `problem`, and enqueue again in 15 minutes.
5. Else → create the host message with the context item, the Run, and its job. Then set `next_at` to the first
   cron time after now, or remove an `at` row.

Step 5 stores the next time together with the Run. A Run that restarts its host therefore cannot fire the
schedule again. Every time that passed is one fire, because the row holds one `next_at`.

The Chat lock orders two schedules of a Chat: the second one meets the live Run of the first. A `next_at`
that is earlier goes first, because step 3 also waits when another schedule of the Chat is due earlier.

A Run that the queue lost blocks its Chat until the owner writes there, as for monitors today.

An error in the transaction enqueues again in one minute. When the datastore is down, no worker gets the job
at all, and pg-boss repeats one that was already out.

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

The model wrote the instruction in a Run of the owner, so it has the authority of what the assistant does for
the owner there. The permission mode bounds the result.

### D5. Times

`at` is a local time and `timeZone` is its zone. A model that writes an offset itself gets it wrong across a
clock change. The default is the zone of the installation, which the temporal anchor already shows to the
model. The row stores the zone, so a later change of the server moves nothing.

`cron-parser` computes the times. pg-boss already brings the same version. Five fields are accepted, and its
extensions such as `L` and `#` are not. A validated zone comes first, because the parser reports an unknown
one badly.

The smallest gap is checked on the parsed minutes: each two of them, across the hour too, are 15 minutes
apart. That refuses a few expressions whose close minutes
never meet, such as `0,50 8,20 * * *`. It is simple, and it never lets a close pair through.

### D6. Who makes one

Only a Run with the origin `owner`. A schedule that makes schedules, or a message of another Chat that makes
one, would let one instruction grow without the owner. Hermes and OpenClaw have the same limit. A job-notice
Run takes the origin of its Run, so it cannot get around this. A monitor-triggered Run has the origin
`owner` today, so a scheduled Run that starts a monitor can reach `schedule` through it. The limits on the
number of schedules bound that, and the owner sees each one. [#2496](https://github.com/usestead/stead/issues/2496)
owns the origin of monitors.

Each Run can remove a schedule, because "stop when the release is out" is a normal instruction.

### D7. Authority

The mode is computed at the fire with `messageRunMode('default', accepted, enabled)`. A stored grant would go
stale, as OpenClaw found. The new origin uses no owner Credential, which `mcp-oauth` requires until a change
allows it. An unattended Run that reads the web and holds the owner's external accounts is the case to decide
with Leo.

### D8. What the owner sees

Session details gets a section **Schedules**, and Settings gets a page **Schedules** with every one. Four
routes serve both: a list for a Chat, a list for the owner, a change of `paused`, and a delete. The existing
live change of a Chat refreshes them. The transcript shows the title and the time at the start of the turn,
as it does for a job notice.

A schedule has no edit form. The owner asks the assistant to change it.

## Threats

- **T1. A page that a Run reads asks for a schedule.** A `bypass` or `default` Run of the owner can then make
  one, and it lasts longer than the Run. → The operator's permission group must allow the tool. The Run it
  starts has no more than `default` and no owner Credential. The owner sees it in the Chat and in Settings.
  The threat model lists the rest as an accepted risk.
- **T2. Another owner.** → Forced row security, a composite key to the Chat, and a worker that acts as the
  owner of the job. A negative test covers each route, the tools, and the worker.
- **T3. A runaway schedule.** → 15 minutes, 10 in a Chat, 50 for an owner, one live Run in a Chat, and the
  limits that each Run has.
- **T4. The instruction in a log or a queue row.** → The job holds ids and a time. Errors name their kind.

## Risks / Trade-offs

- **An unattended Run costs money each day.** → The owner sees each schedule with its next time.
  [#170](https://github.com/usestead/stead/issues/170) owns budgets.
- **A Chat whose Run waits for a quota blocks its schedules for days.** → The schedule fires one time after it.
- **Two open stacks also have a migration with this parent.** → The one that merges later regenerates its
  snapshot.
- **A due reminder can be up to two minutes late behind a live Run.** → A shorter check costs more queries for
  no benefit that an owner sees.

## Migration

One generated migration: the enum value, the table, and the counter. No row changes. Without a schedule,
nothing runs.
