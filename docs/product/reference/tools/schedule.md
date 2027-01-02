---
summary: "The schedule tool: records an instruction that starts a Run in the current Chat at a time"
read_when:
  - you want a reminder, or a report that comes again and again
  - you need to know what a Run that a schedule started can do
  - you need to know why a schedule call is refused
spec: tool-calling
configured_by:
  - ../../operator/schedules.md
  - ../../operator/tool-call-permissions.md
---

# schedule

## Purpose

`schedule` records a title, an instruction, and a time in the current Chat. At
that time Stead starts a Run in the same Chat, and nobody has to be present.
[`unschedule`](unschedule.md) removes it.

## Arguments

- `title`, 1 to 80 characters.
- `prompt`, the instruction for the later Run, 1 to 4,000 characters.
- Exactly one of `at` and `cron`. `at` is a local date and time without an
  offset, such as `2027-01-08T15:00`, at most 366 days away. `cron` has five
  fields, such as `0 8 * * 1-5`. A day of the month together with a day of
  the week means either of them.
- `timeZone`, an IANA zone such as `Europe/Madrid`. Without it, the time is in
  the zone of the installation.

## Result

A successful call returns the number, title, and next time of the schedule, and
the same for each schedule of the Chat. An identical call returns the schedule
that exists and makes no second one.

## Behavior

Stead looks for due schedules each minute. A schedule waits while a Run of its
Chat is live. After downtime it fires one time, and its Run learns the planned
time. A schedule with `at` ends with its fire. A failed Run does not stop a
schedule. A Chat that is archived when a schedule is due pauses it.

A scheduled Run uses the current model of the Chat. Its permission mode is
`default`, or `read-only` when that is the last mode the owner accepted there.
It uses no MCP login or header value of the owner. It cannot start a monitor,
write to another Chat, or make a schedule, until the owner sends a message
during it. That message allows only a new schedule.

The owner sees each schedule in Session details and in Settings, and can pause,
resume, or delete it there.

A time that a clock change of one hour skips fires at the next valid time, and
a repeated one fires once.

`schedule` is read-only for [permission modes](../permission-modes.md).

## Errors

A time that is in the past, does not exist, or has the wrong form is
`invalid_time`. An unknown zone is `invalid_time_zone`. Two times less than 15
minutes apart are `too_frequent`. More than 10 schedules in a Chat, or 50 of
one owner, is `limit`. A Run that the owner did not start is `not_allowed`, and
an archived Chat is `archived`. In a `default` or `read-only` Run, a call
without an allowing `schedule` permission group is rejected as
`permission_denied`. A `bypass` Run does not consult the group.

## Configured by

The operator allows calls with the `schedule` permission group. See
[schedules](../../operator/schedules.md) and
[tool call permissions](../../operator/tool-call-permissions.md).
