---
summary: "The native write tool: create a file, replace one in full, or send a message to another Chat"
read_when:
  - you are creating a file or replacing its whole contents
  - you need to know when create and replace refuse
  - you are sending a message to another Chat, or need to know what comes back
spec:
  - native-file-tools
  - chat-messaging
configured_by:
  - ../../operator/native-files.md
  - ../../operator/knowledge.md
  - ../../operator/chat-messaging.md
---

# write

## Purpose

`write` creates a new file, or with `replace: true` swaps an existing file's
entire contents. It is the tool for a whole-file change; use
[edit](edit.md) for a partial one.

On a `chat://<chat-id>` locator, `write` sends its content as one written
message to another Chat of the same owner.

## Arguments

| Argument  | Meaning                                                                                                          |
| --------- | ---------------------------------------------------------------------------------------------------------------- |
| `path`    | a locator. A `kb://` or `chat://` locator takes no selector                                                      |
| `content` | the file's new contents. An empty string truncates to zero bytes. For a Chat, the message, which cannot be empty |
| `replace` | optional. `true` replaces an existing file instead of creating. Refused for a Chat                               |

## Locators

An absolute path on the current Machine, a `file://` alias, a `machine://`
locator, or a `kb://`
locator; while a Workspace is entered, a relative path is resolved beneath its
root on the Workspace's Machine. An absolute path, a `file://` alias, and a
Workspace-relative path run on the current Machine through its daemon and must
be admitted by that Machine's registered paths. See
[locators](../locators/index.md) and
[enter_workspace](enter-workspace.md#bounds).

`chat://<chat-id>` names a recipient Chat. The scheme and the id accept either
case. The collection, a message locator, and a locator with a selector are
refused. A write to a Chat contacts no Machine. `write` is still offered only
where the operator configures a default Machine.

The selector grammar is not part of `write`. A `kb://` locator that carries one
is refused with `invalid_selector`; on an absolute `path` or `file://` alias a
trailing `:N-M` or `:raw` is part of the filename, so such a write creates or
replaces a file whose name ends in that text. A `machine://` mutation likewise
takes no selector and records its attempt with the locator; it does not bind the
Run to a worker, so a retry on another worker reaches the same Machine. A
session lost after dispatch settles as `outcome_unknown` rather than being
retried; see [machine](../locators/machine.md#behavior).

## Result

A successful write reports the mutated locator and is marked `created` or
`replaced` accordingly, with the written file's line count. A model reads one
status line, with the attribution lines the source adds after it:

```text
created new.ts (216 lines)
```

| Field       | Meaning                                     |
| ----------- | ------------------------------------------- |
| `path`      | the locator the result identifies itself by |
| `created`   | present when create mode ran                |
| `replaced`  | present when replace mode ran               |
| `lineCount` | the written file's line count               |

The written content is not stored: the owner's UI renders it from the call's
`content` argument, and a model never receives it or a diff. A result stored
before this shape can carry `content` and a diff; its status line is unchanged
and the stored content is not rendered.

A write to a Chat reports the canonical locator and the `delivery` of the
message:

```text
sent chat://3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b (started)
```

| `delivery` | Meaning                                                                 |
| ---------- | ----------------------------------------------------------------------- |
| `started`  | the message started a Run in the recipient Chat                         |
| `steered`  | the message goes to the live Run of that Chat at its next step boundary |
| `queued`   | the message stays pending and reaches a later Run                       |

The delivery states what is true at the write. A `steered` message whose Run
ends before it takes the message stays pending.

## Behavior

`write({ path, content, replace? })` creates a new file. A directory root or
Knowledge Space permits creation of missing intermediate directories within
that root. An exact Machine path requires an existing parent unless a directory
root also admits creation of that parent.
With `replace: true`, the tool swaps an existing file's entire contents atomically.
Create mode refuses every existing target with `file_exists` and an intermediate
component that exists as a regular file with `not_regular_file`; on an absolute
path "existing" includes a dangling symbolic link, while a `kb://` locator
refuses a symbolic-link component as `not_found` before the target is reached.
Replace mode asserts an existing regular file and fails an absent or dangling
target with `not_found`, creating nothing. The flag's outcome by target
existence:

| Target | `replace`    | Result                                      |
| ------ | ------------ | ------------------------------------------- |
| absent | absent/false | file created, result marked `created`       |
| exists | absent/false | `file_exists`, bytes untouched              |
| exists | `true`       | contents replaced, result marked `replaced` |
| absent | `true`       | `not_found`, nothing created                |

Replacing an absolute path resolves a symbolic link to its target entry exactly
as `edit` does, preserving that file's permission bits; a `kb://` target must
have an existing regular-file leaf and creates no directory. Empty content
truncates the file to zero bytes. Each mode's refusal message names the other:
`file_exists` points at `replace: true`, and the replace `not_found` states that
omitting the flag creates a new file.

A `kb://` create builds missing directories one component at a time; see
[kb](../locators/kb.md#behavior).

A write is fenced by the same attempt record as every native mutation; see
[mutation recovery](../mutation-recovery.md). A write inside a registered
directory root triggers that directory's instruction chain. An exact Machine
path outside every directory root starts no directory chain. A `kb://` write
triggers its Space's chain. See [instruction files](../instruction-files.md).

In a Run with an active Workspace pin, the Hub checks the projected path and
the Machine-resolved destination before dispatch. Both must be on the pinned
Machine and within the pinned root. For a new file, the check uses the
destination resolved from the deepest existing ancestor. A symbolic link that
resolves outside the root is refused before dispatch. Path changes after this
check can redirect the write and are not prevented by the pin. If the
destination cannot be verified, the Hub refuses the write. A `kb://` write
keeps its owner-scoped Knowledge authority and is not subject to the Workspace
pin. A write to a Chat is not subject to it either. See [Workspace pin](enter-workspace.md#workspace-pin).

### Messages to a Chat

A message reaches the recipient Chat as a context item, not as a message of the
owner. The item names the sender Chat. It asks the model to act on the message
within the permissions of its own Run. The item shows the first 16,000
characters of a longer message. Stead stores the full text as an
[artifact](../locators/artifact.md) of the recipient Chat if that Run can read
one and the text is not larger than the artifact size limit. Otherwise the item
states how many characters it leaves out, and the recipient cannot read them.

Messages reach a Chat in the order of their writes:

- A Chat with no live Run starts one for the oldest pending message. This also
  holds after a Stop or a failed Run.
- A live Run takes a message as it takes a steer. Three live Runs do not: a Run
  with a higher [permission mode](../permission-modes.md) than the Run of the
  writer, a Run that only compacts the Chat, and a Run that the owner asked to
  stop. The message then stays pending, and so does each later one.
- When a Run completes and no queued owner item starts one, the oldest pending
  message starts a Run. A completed Run that the owner asked to stop starts none.
  After a Run that does not complete, a pending message waits for the next
  message or the next Run.
- If the start after a completed Run fails, the message stays pending. The next
  message or the end of the next completed Run tries again. The owner can delete
  a pending message.

A Run that a message starts works in the Workspace of the recipient Chat, with
the model and effort settings of that Chat. Its permission mode is the lower of
two modes: the mode of the Run that wrote, and the owner-accepted mode of the
recipient Chat. If that mode is not enabled, the Run has the highest enabled mode
below it.

The recipient sends a written message to the sender Chat with an ordinary
`write`. Stead treats that message as a
[write back](../../glossary.md#conversation), which is itself an answer, under
two conditions:

- A first message from the Chat it goes to started the turn of the Run that
  writes.
- The owner sent nothing to the Chat of that Run after that first message. A
  steer counts.

Every other message is a first message. That includes a message from a Run that a
write back started, and one from a Run that another message only joined.

If a message starts a Run, that turn sends the sender Chat something in two other
cases:

- A first message started the Run, the Run completes, and no Run of the turn sent
  a written message to the sender Chat. Stead sends the final
  reply one time, as a fallback relay. A reply without text sends nothing. If a
  follow-up Run took the reply over, the end of that Run can send its own, under
  the same conditions.
- The Run ends `failed` or `expired`. Stead sends a failure notice, also after
  the turn wrote to the sender Chat. A write back gets this notice too.

A Stop sends neither. A message that joined a live Run causes neither. A relay or
a failure notice can start a Run in the sender Chat, and nothing goes back for
that Run.

Each message, relay, and failure notice counts against the limit of its write
chain. At the limit, `write` returns `rate_limited`, and Stead drops a relay or
a failure notice. The transcript of the Chat whose Run ended then shows a
notice. The operator sets
[the limit](../../operator/chat-messaging.md#limit-an-exchange).

## Errors

`file_exists` reports an existing target in create mode, and `not_regular_file`
an intermediate component that is a regular file. `not_found` reports an absent
replace target or a refused `kb://` symbolic-link component. `invalid_selector`
reports a `kb://` locator carrying a selector. A target outside the current
Machine's registered paths fails with `path_not_registered`, and a daemon that
cannot serve before the request is sent fails with `machine_unavailable`. A
connection lost after the request was sent settles as `outcome_unknown`: the
write may have committed, so inspect the file before authoring a new attempt
(see [mutation recovery](../mutation-recovery.md#unknown-outcome)). The shared
vocabulary is in [read](read.md#errors). `workspace_pin_denied` reports a Machine
write whose projected or resolved destination is outside the pin, on another
Machine, or unavailable for verification. Covered calls remain refused until
verification succeeds or the owner removes the pin from an idle Chat.

A write to a Chat that returns an error sent nothing:

| Type                    | Cause                                                                                     |
| ----------------------- | ----------------------------------------------------------------------------------------- |
| `invalid_path`          | the locator is malformed, or it names the collection, a message, or a selector            |
| `invalid_input`         | `replace` is `true`, or `content` is empty                                                |
| `not_found`             | the Chat is absent, deleted, or of another owner. The three give one result               |
| `unsupported_operation` | the locator names the Chat of the Run itself                                              |
| `conflict`              | the recipient Chat is archived                                                            |
| `unavailable`           | the owner has not started a Run there yet, or the Chat cannot start one with its settings |
| `rate_limited`          | the write chain is at its limit. The error tells the model not to repeat the write        |
| `executor_unavailable`  | the Run was stopped or ended, or another worker took it over                              |
| `execution_failed`      | the write failed before its commit, so a repeat is safe                                   |

The one exception is `outcome_unknown`. The call timed out, was interrupted, or
lost its commit, and Stead cannot tell whether the message was sent.

## Configured by

- [Native files](../../operator/native-files.md) enables the `write` entry, and
  [Machines](../../operator/machines.md) declares the Machine a bare path uses.
- [Personal Knowledge](../../operator/knowledge.md) configures the Knowledge root
  behind `kb://`.
- [Messages between Chats](../../operator/chat-messaging.md) limits and refuses
  writes to a Chat.

A write is gated by the `write` permission group, described in
[tool-call permissions](../../operator/tool-call-permissions.md).
