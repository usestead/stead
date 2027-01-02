---
summary: "The task tool: create a subagent, a Chat of the same owner that works on one task and returns its final reply"
read_when:
  - you need to know what a subagent starts with and what comes back
  - you need to know why a task call is refused
spec: chat-messaging
configured_by: ../../operator/subagents.md
---

# task

## Purpose

`task` creates a subagent: a new Chat of the same owner that starts work on one
task at once. The call returns before that work ends. The final reply of the
subagent arrives later in the Chat that made the call.

## Arguments

| Argument | Meaning                                                     |
| -------- | ----------------------------------------------------------- |
| `title`  | the title of the new Chat, 1 to 200 characters              |
| `prompt` | the task. It is all that the subagent sees of the work here |

## Result

A successful call returns the title and the locator of the new Chat, as
`created subagent chat://<id>`.

## Behavior

The subagent has the Project and the Workspace binding of the Chat that created
it, with its [Workspace pin](enter-workspace.md#workspace-pin). Both Chats work
in one file tree. The subagent uses the operator's `defaults.subagentSelector`,
or without one the model selection of the Chat that created it.

Its Run has the [permission mode](../permission-modes.md) of the Run that called
`task`. A message from another Chat cannot raise that mode. A send of the owner
in the subagent sets a mode of its own. A `read-only` Run cannot create a
subagent.

The prompt is a written message, so the rules of
[messages to a Chat](write.md#messages-to-a-chat) decide what comes back: the
final reply one time, or a notice when the Run fails or expires. A stopped Run
returns nothing. Only the first turn answers. A Run that a background job starts
in the subagent after its final reply returns nothing, so its first message
tells it to wait for its jobs.

[`read`](../locators/chat.md) on the locator shows the work before the reply.
`write` on it sends a correction or more work, with the context of the subagent
intact. [`stop`](stop.md) on it ends its Run.

The Chat list, `chat://`, a date listing, the recency digest, and a search of
all Chats leave a subagent out. An exact locator reads and searches it. When the
owner deletes the Chat that created it, the subagent becomes an ordinary Chat in
those lists. A fork of a subagent is an ordinary Chat too.

The owner sees the subagents of a Chat in its **Session details**, with their
state, and the page of a subagent links back to the Chat that created it. The end
of delegated work raises no "Reply ready" notice. The end of a Run that the owner
started in the subagent does.

## Bounds

A subagent cannot create a subagent, and `task` is not offered to it. A Chat can
have 8 live subagents by default. Each call adds one message to the
[write chain](../../operator/chat-messaging.md#limit-an-exchange) and needs a
free place there for each answer that is due.

## Errors

| Type                    | Cause                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------- |
| `invalid_input`         | an empty `title` or `prompt`, or a `title` that is too long                            |
| `rate_limited`          | too many live subagents, or no place on the write chain                                |
| `unsupported_operation` | the Chat is a subagent                                                                 |
| `conflict`              | the Chat is archived                                                                   |
| `unavailable`           | no Run can start with the current settings                                             |
| `executor_unavailable`  | the Run was stopped or superseded                                                      |
| `execution_failed`      | the transaction failed. Nothing changed                                                |
| `outcome_unknown`       | the commit failed or its worker died. See [mutation recovery](../mutation-recovery.md) |

A refused call creates no Chat and adds nothing to the write chain.

## Configured by

The operator allows calls with the `task` permission group. Set the group to
`false` and Stead does not offer the tool. See
[subagents](../../operator/subagents.md).
