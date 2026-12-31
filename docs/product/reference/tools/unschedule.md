---
summary: "The unschedule tool: removes one schedule from the current Chat"
read_when:
  - you need to know what a model's unschedule call removes
  - you need to know why an unschedule call is refused
spec: tool-calling
configured_by:
  - ../../operator/schedules.md
  - ../../operator/tool-call-permissions.md
---

# unschedule

## Purpose

`unschedule` removes a schedule that [`schedule`](schedule.md) made in the
current Chat. It starts no Run after that.

## Arguments

Pass `id`, the number of the schedule in this Chat.

## Result

A successful call returns the number, title, and next time of each schedule
that remains.

## Behavior

Each Run of the Chat can remove a schedule, also the Run that the schedule
started. A live Run of the schedule continues. No later schedule of the Chat
takes the number again. `unschedule` is read-only for
[permission modes](../permission-modes.md).

## Errors

A number that the Chat does not have is `not_found`. That result also lists
each schedule of the Chat. In a `default` or `read-only` Run, a call without an
allowing `unschedule` permission group is rejected as `permission_denied`. A
`bypass` Run does not consult the group.

## Configured by

The operator allows calls with the `unschedule` permission group. See
[schedules](../../operator/schedules.md) and
[tool call permissions](../../operator/tool-call-permissions.md).
