---
summary: "The stop tool: asks for the end of listed background jobs or subagents of the current Chat and reports their states"
read_when:
  - you need to know what a model's stop call changes and returns
  - you need to know how a late or refused stop is reported
spec: tool-calling
configured_by:
  - ../../operator/background-jobs.md
  - ../../operator/subagents.md
---

# stop

## Purpose

`stop({ jobs })` ends running [background jobs](../locators/job.md) of the
current Chat. A job that already settled keeps its state. It also ends the Run
of a [subagent](task.md) of the current Chat.

## Arguments

| Field  | Meaning                                                                                    |
| ------ | ------------------------------------------------------------------------------------------ |
| `jobs` | 1 to 16 locators: job records such as `job://bash-4`, or subagents such as `chat://<uuid>` |

The scheme matches without case. A job output locator, a message locator, a
selector, and any other scheme are refused.

## Result

A success holds `jobs`, one entry per locator in input order: `job`, `state`,
and `stopped_by` when a stop ended the job (`assistant` for this tool). A
job that settled before the call keeps its state and stopper.

`subagents` is present when the call named one. Each entry holds `subagent` and
`state`: `running`, `completed`, `failed`, `cancelled`, or `expired`.
`owner_at_work` marks a subagent whose live Run the owner started.

Every target is resolved in the owner's scope before any request is recorded. An
unknown job, a job of another Chat or owner, or a Chat that this Chat did not create, makes the whole call
`not_found`, and no request is recorded for any of them. A malformed or
output locator is `invalid_input`.

## Behavior

The call records one stop request for each running job and signals the Machine
daemon, in one transaction. It then waits up to 5 seconds, shared by all jobs
of the call. The daemon settles a job it hosts directly; another daemon's job
is read every 250 ms. A job still running when the wait ends is reported as
`running`. Its request is stored, so the daemon stops it after it proves
termination. A daemon that has lost the job settles it as `lost`.

Host termination proof covers the job's managed process group. Detached
descendants that leave that group are outside the proof.

A successful recorded result consumes, atomically with its `tool.completed`
event, only the pending notices for jobs reported in settled states. The event
keeps the exact consumed notice ids as server-private metadata; they are not
part of the tool output. A job reported as `running` consumes no notice. A
Run cancelled before the result is persisted consumes none. If the stored
result is discarded, restoration returns only those exact previously consumed
notices that still exist; an owner-withdrawn notice is not recreated. Reading
a job never consumes its notice. See the
[job locator](../locators/job.md#pending-notices) for notice delivery and
context behavior.

A repeated call requests the stop again. `stop` records no native attempt.

### Subagents

The call requests the cancellation of the live Run of a subagent, as the owner's
Stop does, and waits for it in the same 5 seconds. A Run that the owner started
in the subagent continues, and so do the background jobs of the subagent: only the
owner can stop those, on its page. A stopped subagent sends no final reply and no failure
notice, and a `write` to it can start other work. A call that names only
subagents needs no host Machine.

The `execute_code` classification and the host-capability gate apply: the tool
is offered with `bash` or `task`, a job needs a configured host Machine, the call
needs its own `tools.permissions` group, and a `read-only` Run refuses it.

## Errors

`not_found`, `invalid_input`, `executor_unavailable`, `permission_denied`, `cancelled`.

## Configured by

[background jobs](../../operator/background-jobs.md) and
[native files](../../operator/native-files.md).
