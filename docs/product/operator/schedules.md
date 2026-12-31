---
summary: "Schedules: provision the function that finds them, allow the tools, and know what an owner and a scheduled Run can do"
read_when:
  - you need to enable schedules, or turn them off
  - a schedule is due and no Run starts
  - you need to know what a Run with nobody present can do and cost
behavior:
  - ../reference/tools/schedule.md
  - ../reference/tools/unschedule.md
---

# Schedules

An owner asks in a Chat for a reminder or a regular report. The assistant
records it with [`schedule`](../reference/tools/schedule.md), and Stead starts a
Run in that Chat at each time, with nobody present.

## Provision the database

A worker finds the due schedules of all owners through one database function.
The function needs the `app_rls` role as its owner, so run the provisioning
after the migration that adds it:

```bash
pnpm db:migrate
pnpm db:provision-rls
```

Without Docker Compose, run `docker/postgres/rls-function-owner.sql` as a
superuser, as [the migration steps](scaling.md#drizzle-v1-rc5-migration-upgrade)
describe.

Without this step the assistant still records schedules, and none of them
starts a Run. Each process that executes Runs looks at its start and then each
minute. A look that fails writes this error, with the kind of the database
failure after the colon:

```text
Cannot look for due schedules: … Run pnpm db:provision-rls if the database is not provisioned.
```

## Allow the tools

`schedule` and `unschedule` each need a permission group. The example
configuration allows both:

```jsonc
{
  "tools": {
    "permissions": {
      "schedule": { "allow": true },
      "unschedule": { "allow": true },
    },
  },
}
```

An existing configuration without these groups rejects both calls in a
`default` or `read-only` Run. A `bypass` Run does not consult the groups. To
turn new schedules off in every mode, set `"schedule": false`. That does not
stop the schedules that exist.

Both tools are read-only for
[permission modes](../reference/permission-modes.md), so a `read-only` Run can
record a schedule. [Tool-call permissions](tool-call-permissions.md) describes
the groups and when a change applies.

## What the owner can do

Session details of a Chat has the section **Schedules**. The page **Schedules**
in Settings lists the schedules of all Chats of the owner, each with a link to
its Chat. Each entry shows the time rule, the next time in the zone of the
schedule, and the instruction.

- **Pause** stops the schedule. A paused schedule starts nothing.
- **Resume** continues at the first planned time after now, so the times during
  the pause are lost. A single time that passed during the pause is due at once.
  Stead refuses a resume in an archived Chat.
- **Delete** removes the schedule. A Run that it already started continues.

There is no form that adds or edits a schedule. The owner asks the assistant,
which removes the schedule and records another one.

An active entry whose time passed says since when it is due, and a paused one
says when it was due. Three causes are normal for an active one:

- A Run of the Chat is live or waits, for example for a quota. The schedule
  starts after it.
- The owner has not sent a message in the Chat. The entry asks for one. It shows
  the same text when you enabled no permission mode that the Run may use. A
  scheduled Run needs `default` or `read-only`, so a message does not help while
  only `bypass` is enabled. Enable one of the two and restart.
- No model is usable for the Chat. The entry says so.

In the last two cases Stead tries again each 15 minutes. After the owner sends a
message or picks another model, a pause and a resume end that wait. For a cron
expression, the resume also skips the time that is due.

The lists refresh after an action of the owner, and when a Run of the Chat
starts, changes its status, or ends. A schedule that only gets a problem, or that Stead pauses in an archived Chat,
shows it after the owner reloads the page.

The owner routes are:

| Route                                 | Effect                                        |
| ------------------------------------- | --------------------------------------------- |
| `GET /api/v1/chats/:chatId/schedules` | The schedules of one Chat                     |
| `GET /api/v1/schedules`               | Every schedule of the owner, with Chat titles |
| `PATCH /api/v1/schedules/:id`         | `{"paused": true}` or `{"paused": false}`     |
| `DELETE /api/v1/schedules/:id`        | Removes the schedule                          |

## Limits

A Chat holds at most 10 schedules and an owner at most 50, paused ones included.
Two times of one cron expression are at least 15 minutes apart. No setting
changes these numbers.

A schedule of an idle Chat starts within about two minutes of its time. After
downtime it starts one Run, however many times it missed.

Stead has no budget for these Runs. Each one costs what any other Run in its Chat
costs.

## What a scheduled Run cannot do

Nobody is present to stop a scheduled Run, so it has less authority than a Run
of the owner:

- Its permission mode is `default` at most. It is `read-only` when that is the
  last mode that the owner accepted in the Chat. The permission groups that are
  in force when it executes apply to it.
- It uses no MCP login and no header value of the owner. Servers that you
  configured stay available.
- It cannot start a monitor and cannot write to another Chat, in any mode. A
  message of the owner during the Run does not change that.
- It cannot record a schedule until a message of the owner reaches it. It can
  remove one.

The [threat model](../threat-model.md) names the risks that remain.

## Failover

A scheduled Run has the origin `schedule`, with a row of its own in `failover`.
Its cells are off by default. A failed scheduled Run then stays failed, and the
schedule goes on at its next time. To move to the next candidate of the model
role instead:

```jsonc
{
  "failover": {
    "schedule": { "availability": "on" },
  },
}
```

[Model roles](providers/routing.md#model-roles-and-default-selectors) describes
the cells.
