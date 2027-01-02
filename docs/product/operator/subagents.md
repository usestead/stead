---
summary: "Subagents: allow the task tool, choose a model for subagents, and limit how many work at once"
read_when:
  - you need to allow, limit, or turn off subagents
  - you need to size workers for Chats that delegate work
behavior:
  - ../reference/tools/task.md
---

# Subagents

A Run can call [`task`](../reference/tools/task.md) to create a subagent. A
subagent is a Chat of the same owner, and its Runs cost what any other Run
costs.

## Allow or refuse

`task` needs a permission group in the `default` mode. The example configuration
has one:

```jsonc
{
  "tools": {
    "permissions": {
      "task": { "allow": true },
    },
  },
}
```

`false` turns the tool off. The `write` group is separate: a reject clause on
`chat://` there does not refuse `task`, and it does not stop the answer of a
subagent.

[`stop`](../reference/tools/stop.md) ends the Run of a subagent. It is offered
when `bash` or `task` is, and it needs its own group.

## Choose a model

`defaults.subagentSelector` names one model id or one `@role` for each new
subagent. Without it, a subagent uses the model selection of the Chat that
created it. Startup fails when the selector does not resolve. A change applies to
new subagents.

## Limit the work

```jsonc
{
  "runs": {
    "maxLiveSubagents": 8,
    "maxWritesPerChain": 100,
  },
}
```

`runs.maxLiveSubagents` is the number of subagents of one Chat that can have a
Run that is not terminal. A Run that waits on a usage limit counts. At the limit,
`task` returns `rate_limited`. The default is 8, and `null` removes the limit.
Zero fails startup. The limit applies to `task` only: a `write` can start a Run
in an idle subagent at the limit.

[`runs.maxWritesPerChain`](chat-messaging.md#limit-an-exchange) limits the total.
Each subagent takes two places there, one for its task and one for its answer.

A subagent takes a Run slot of a worker like any other Chat. With a Run
concurrency of 4, a Chat with 8 live subagents fills the installation until some
of them end. Raise the [concurrency](scaling.md#capacity) or lower the limit when
several owners share the workers.

## Roll out

The migration needs Postgres 15 or later. Update each worker before the API, as
an older worker refuses a message to a subagent. To roll back, set `task` to
`false`, wait until no subagent has a live Run, and remove `defaults.subagentSelector`
and `runs.maxLiveSubagents`, because startup fails on an unknown key. The older
revision then shows subagents in the Chat list.
