---
summary: "Messages between Chats: what a message can start, the write chain limit, and how to refuse messages"
read_when:
  - you need to limit or refuse messages that one Chat sends to another
  - you need to know which permission mode a Run gets when a message starts it
behavior:
  - ../reference/tools/write.md
  - ../reference/locators/chat.md
---

# Messages between Chats

A Run can call `write` on `chat://<uuid>` to send a message to another Chat of
its owner. [write](../reference/tools/write.md#messages-to-a-chat) describes the
delivery and what comes back. A message never reaches a Chat of another owner.

The intended use is one Chat that hands work to others. Each Chat keeps its own
Workspace. An owner can work from one Chat, for example on a Knowledge Space,
and send work to a Chat for each of several repositories.

## Before you deploy

The feature has no setting that turns it on. A `write` permission group with
`"allow": true` admits messages from the first deploy, and the example
configuration has such a group. To refuse them, add the
[reject clause](#refuse-messages) first. The release is also a
[revision boundary](scaling.md#chat-to-chat-messaging-revision-boundary).

## What a message can start

A message can start a Run in a Chat that the owner does not have open. That Run
uses the Workspace, the model, and the effort settings of its Chat, and it costs
what any other Run there costs.

Its permission mode is the lower of two modes: the mode of the Run that wrote,
and the mode of the latest Run that the owner started in the recipient Chat. If
you do not enable that mode, Stead uses the highest enabled mode below it. If
you enable none of them, no message can start a Run there. A Chat in which the
owner has not started a Run takes no message.

Three limits of that rule are accepted:

- **A monitor is outside it.** A Run that a message started can arm a
  [monitor](../reference/tools/monitor.md). When the monitor later starts a Run,
  that Run has the mode that the owner last accepted in its Chat, and `default`
  where that mode is `bypass`. The final reply of a `read-only` Run starts a
  `read-only` Run in the sender Chat. A monitor of that Run can thus lead to a
  `default` Run. A monitor that a Run of the owner armed earlier in the sender
  Chat leads to the same `default` Run, because that Run also has the reply in
  its history.
- **A Workspace pin does not follow a message.** The
  [pin](../reference/tools/enter-workspace.md#workspace-pin) restricts the tools
  of its own Chat. A Chat with a pin can send a message to a Chat without one.
- **A mode does not limit reads.** A Run in the recipient Chat can read its own
  Workspace and send what it read back to the sender.

A `read-only` Run cannot send a message, because that mode admits no `write`.
Stead still sends its final reply or its failure notice to the sender Chat under
the conditions of [write](../reference/tools/write.md#messages-to-a-chat).

## Limit an exchange

Two Chats can answer each other without the owner. `runs.maxWritesPerChain`
bounds that:

```jsonc
{
  "runs": {
    "maxWritesPerChain": 100,
  },
}
```

The value is the number of messages in one write chain. A chain spans all Chats
that take part. Each written message, fallback relay, and failure notice adds
one. The default is 100, and `null` removes the limit. Zero fails startup.

An action of the owner begins a new write chain: a send, a queued message that
starts its Run, a steer, an interrupt, Continue, Regenerate, or `/compact`. A Run
that a monitor starts also begins one. The number of
[monitor wakes](../reference/tools/monitor.md) has its own limit.

At the limit, `write` returns `rate_limited`, and the Run continues without the
message. Stead also drops a relay or a failure notice at the limit. No model
learns of the drop. The transcript of the Chat whose Run ended shows a notice to
the owner.

Workers read the value at startup. After a restart with a lower value, a chain
that already has more messages takes no other.

## Refuse messages

Add a reject clause to the `write` group, beside the clauses it already has:

```jsonc
{
  "tools": {
    "permissions": {
      "write": {
        "allow": true,
        "reject": [{ "field": "path", "regex": "^chat://" }],
      },
    },
  },
}
```

A clause can also name one Chat, as in `^chat://<uuid>$`.
[Tool-call permissions](tool-call-permissions.md) describes how clauses match.

A `bypass` Run skips every permission group, so the clause does not refuse its
messages. To refuse them all, do not enable `bypass` in `tools.permissionModes`.

The clause refuses new `write` calls only. Stead sends the rest without a `write`
call, so these still go:

- A message that is already pending. The owner deletes it in the pending list of
  its Chat.
- The final reply or the failure notice of a turn that a message started. A
  [write back](../glossary.md#conversation) gets only the notice. A Stop of the
  live Run prevents both.

[The limit](#limit-an-exchange) bounds what can follow from them.
