# Proposal

## Why

Stead works only when someone sends a message. A Chat can wait for a job or watch a pull request, but it
cannot do anything at a time. "Every weekday at 08:00, summarize my open pull requests" and "remind me on
Friday" are the first things that people ask of a personal assistant, and each assistant product that the
research covers has them. Leo named personal assistant bots as a focus on 2026-12-31. The issue
[#2538](https://github.com/usestead/stead/issues/2538) holds the decisions and their evidence.

## What Changes

- The assistant records a schedule in its Chat with the new tool `schedule`: a title, an instruction, and
  one instant or a cron expression in a time zone. `unschedule` removes it.
- At each time Stead starts a Run in that Chat, and the model gets the instruction as a context item. The
  reply is an ordinary reply of the Chat.
- A schedule waits while a Run is live. After downtime it fires one time.
- A scheduled Run takes the lower of `default` and the mode that the owner last accepted in that Chat. It has the new Run origin `schedule`, with its own column in the failover matrix. It uses no owner
  Credential, and it starts no Run in another Chat and no monitor.
- The owner sees the schedules of a Chat in Session details, and all of them in Settings. There the owner
  pauses, resumes, and deletes them.

## Non-goals

- A new Chat for each fire. A schedule runs where it was made.
- Triggers other than time: webhooks, repository events, messages.
- A form in which the owner writes a schedule. The owner asks for it in the Chat.
- A change to a schedule in place. The assistant removes it and makes another.
- A reply that reaches nobody because there is nothing to report.
- Budgets for unattended Runs, which [#170](https://github.com/usestead/stead/issues/170) owns.

## Assumptions

- Leo delegated contract decisions on 2026-12-31 and asked not to be consulted. The design settles the open
  questions and names them.
- The installed `cron-parser` 5.10.7 handles time zones and daylight saving. A probe with it is the
  evidence.

## Capabilities

### New Capabilities

- `scheduled-runs`: the schedule, its two tools, the due time, the Run that it starts, its limits, and what
  the owner sees.

### Modified Capabilities

- `model-failover`: the Run origin `schedule`, and its column in the matrix.
- `context-injection`: the producer `schedule` in the author-time order, and what the packaged prompt says
  about it.
- `chat-messaging`: a scheduled Run is on a new write chain.

## Impact

- `apps/api`: one table with forced RLS, one value of the `run_origin` enum, one
  discovery function, one cron queue, two tools with their descriptions, one packaged context item, one
  exception in the packaged prompt, and four owner routes. An operator runs `db:provision-rls` again. `cron-parser` becomes a direct
  dependency. The clients are regenerated.
- `apps/web`: a section in Session details, a page in Settings, and the row of a scheduled turn.
- Documentation: tool reference pages, an operator page, the threat model, the glossary, and SPEC.
