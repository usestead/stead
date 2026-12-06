---
summary: "Switch a Bash background job from settlement notices to output notices"
read_when:
  - you need the assistant to react to stdout or stderr before a job exits
spec: background-jobs
configured_by: ../../operator/background-jobs.md
---

# monitor

## Purpose

Use `monitor` for a job that emits infrequent lines or events that need a response before exit. Leave ordinary jobs in settlement mode. Use [`wait`](wait.md) if the next action needs the exit result.

## Arguments

`job` is the record locator that [`bash`](bash.md) returns for a background job.

## Locators

Supply a `job://bash-<n>` locator in the current Chat. Do not include an output name.

## Result

The result identifies the job and says whether monitoring is active. If the job already settled, the result gives its state and does not change it.

## Behavior

An output notice names the streams with new captured bytes. Use [`read`](read.md) on the job's `stdout` or `stderr` if you need the text. A notice can include output captured just before `monitor` was called.

An active Run receives notices at step boundaries. An idle Chat can start a host Run under its usual job-notice rules. The job does not send a settlement notice, but `wait` can still return its exit result.

## Bounds

The Machine groups output changes. A notice does not correspond to one write or line. Each job can produce at most 32 output notices. Use [`stop`](stop.md) to end the job.

## Errors

A malformed record locator returns `invalid_input`. A job from a different Chat or owner returns `not_found`.

## Configured by

[Background jobs](../../operator/background-jobs.md).
