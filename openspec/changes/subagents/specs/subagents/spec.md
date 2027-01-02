## Purpose

A Run can delegate one bounded task to a subagent: a Chat of the same owner that Stead creates for the
task and that returns its final reply. This capability owns the `task` tool, the authority and the
bounds of a subagent, the stop of one, and where the owner sees it.

## ADDED Requirements

### Requirement: Task creates a subagent

`task` MUST take a `title` and a `prompt`. It MUST create one Chat that belongs to the owner of the
source Run, and MUST send the prompt there as a written message. The call MUST return the locator of
the new Chat before the subagent completes. A refused call MUST create no Chat, no message, and no Run.

#### Scenario: A Run delegates a task

- **WHEN** a Run calls `task` with the `title` `Check hosts` and a `prompt`
- **THEN** the result holds `chat://<id>` of a new Chat with that title
- **AND** a Run of that Chat starts, and the source Run continues

#### Scenario: An empty prompt

- **WHEN** a Run calls `task` with an empty `prompt`
- **THEN** the call returns `invalid_input`, and no Chat is created

### Requirement: A subagent starts in the place of its creator

The new Chat MUST have the Project and the Workspace binding of the source Chat, with its Workspace
pin. It MUST use `defaults.subagentSelector` when the operator sets it. Without it, the new Chat MUST
use the model selection of the source Chat.

#### Scenario: The Workspace is shared

- **WHEN** a Run of a Chat that is bound to `/srv/app` calls `task`
- **THEN** the first Run of the subagent has the same Workspace root on the same Machine

#### Scenario: The operator sets a role

- **WHEN** the operator sets `defaults.subagentSelector` to `@task`, and a Run calls `task`
- **THEN** the first Run of the subagent uses the selector `@task`

### Requirement: The final reply returns to the creator

The first turn of a subagent is the turn of a first message from the source Chat. Its end MUST follow
the rules of `chat-messaging` for the fallback relay and the failure notice. Those rules send nothing
for a stopped Run or for a final reply without text. The description of `task` MUST tell the model
that a stopped subagent sends nothing.

#### Scenario: The subagent completes

- **WHEN** the Run of a subagent ends `completed` and did not write to the source Chat
- **THEN** the source Chat gets one fallback relay with the final reply

#### Scenario: The subagent fails

- **WHEN** the Run of a subagent ends `failed`
- **THEN** the source Chat gets one failure notice

#### Scenario: The owner stops the subagent

- **WHEN** the owner stops the first Run of a subagent
- **THEN** the source Chat gets no message

### Requirement: A subagent has no more authority than its creator

The first Run of a subagent MUST have the permission mode of the source Run, or a lower mode when the
operator does not enable it. A later message from another Chat MUST NOT raise that mode. Only a Run
that the owner starts in the subagent can set a higher mode.

#### Scenario: A read-only Run cannot spawn

- **WHEN** a `read-only` Run calls `task`
- **THEN** the call is rejected, and no Chat is created

#### Scenario: A bypass Chat does not raise a default subagent

- **WHEN** a `default` Run creates a subagent, and a `bypass` Run of another Chat then writes to it
- **THEN** the Run of the subagent has the mode `default`

#### Scenario: The owner raises the mode

- **WHEN** the owner sends with `bypass` in a subagent that a `default` Run created
- **THEN** the Run of that send has the mode `bypass`

### Requirement: A subagent cannot create a subagent

Stead MUST NOT offer `task` to a Run of a subagent. It MUST refuse such a call.

#### Scenario: A nested spawn

- **WHEN** a Run of a subagent calls `task`
- **THEN** the call is refused, and no Chat is created

### Requirement: A Chat with many live subagents gets no more

A subagent is live while it has a Run that is not terminal, a waiting Run included. `task` MUST refuse
with `rate_limited` when `runs.maxLiveSubagents` subagents of the source Chat are live. The default
MUST be 8, and `null` MUST mean no limit. The limit MUST also hold for calls of one step that run at
the same time. A `write` to an idle subagent MUST NOT be refused for this limit.

#### Scenario: The limit is reached

- **WHEN** a Chat has 8 live subagents, and a Run of the Chat calls `task`
- **THEN** the call returns `rate_limited` and names the limit

#### Scenario: Two calls at the limit

- **WHEN** a Chat has 7 live subagents, and one step calls `task` two times
- **THEN** one call succeeds, and the other call returns `rate_limited`

#### Scenario: A subagent that waits on a usage limit

- **WHEN** the Run of a subagent is `awaiting_quota`
- **THEN** the subagent counts as live

### Requirement: A spawn is charged to the write chain with its answer

Each accepted `task` call MUST add one message to the write chain of the source Run. The chain MUST
then still have a place for the answer of each live subagent of the source Chat, the new one included.
Without those places, `task` MUST refuse with `rate_limited`, and nothing MUST be created or charged.

#### Scenario: The write chain is full

- **WHEN** the write chain of the source Run holds `runs.maxWritesPerChain` messages, and the Run calls `task`
- **THEN** the call returns `rate_limited`, and no Chat is created

#### Scenario: No place for the answer

- **WHEN** the limit is 100, the chain holds 99 messages, and a Run without live subagents calls `task`
- **THEN** the call returns `rate_limited`, and the chain still holds 99 messages

### Requirement: A spawn is not repeated after a worker failure

A `task` call with a recorded attempt MUST NOT run again. A Run that stopped after such a call MUST
settle as `durable-runs` specifies for a recorded native effect. The subagent MUST continue, and its
answer MUST still reach the source Chat.

#### Scenario: The worker stops after the commit

- **WHEN** a worker stops after a `task` call committed, and another worker takes the Run
- **THEN** the source Chat has one subagent for that call, and the source Run ends `failed` with `outcome_unknown`
- **AND** the final reply of the subagent still reaches the source Chat

### Requirement: A subagent knows that it is one

The first message of a subagent MUST state that the Chat is a subagent, name the source Chat by its
locator, and state that the final reply returns to that Chat. It MUST tell the model to wait for its
background jobs before that reply, because a later Run returns nothing. It MUST NOT state a permission
mode. The prompt MUST have the boundary of a written message body.

#### Scenario: The first model request

- **WHEN** the first Run of a subagent sends its first model request
- **THEN** the request holds one context item with those statements and the prompt

#### Scenario: A prompt that closes the boundary

- **WHEN** the `prompt` contains the closing delimiter of the body
- **THEN** the text stays inside the body

### Requirement: Stop ends the Run of a subagent

`stop` MUST accept the locator of a subagent of the current Chat and MUST request the cancellation of
its live Run. It MUST NOT stop a Run that the owner started there, and MUST say so. A locator of any
other Chat MUST return `not_found`, and the call MUST stop nothing. The stop of a subagent MUST NOT
need a Machine. Its description MUST say that a stopped subagent sends no reply.

#### Scenario: A Run stops its subagent

- **WHEN** a Run calls `stop` with the locator of its subagent, whose Run is live
- **THEN** that Run ends `cancelled`, and the source Chat gets no fallback relay

#### Scenario: Another Chat of the owner

- **WHEN** a Run calls `stop` with the locator of a Chat that it did not create
- **THEN** the call returns `not_found`, and the Run of that Chat continues

#### Scenario: The owner took over

- **WHEN** the owner sent a message in a subagent, and a Run of the source Chat calls `stop` with its locator
- **THEN** the Run that the owner started continues, and the result says that the owner is at work there

#### Scenario: A monitor started the Run

- **WHEN** a monitor of a subagent started its live Run, and a Run of the source Chat calls `stop` with its locator
- **THEN** that Run ends `cancelled`

### Requirement: Subagents stay out of the lists of Chats

These lists MUST omit a Chat while the Chat that created it exists: the Chat list, `chat://`, a date
listing, the recency digest, and a search of all Chats. An exact locator MUST still read it, and a pin
that the owner set MUST still show it. When the owner deletes the source Chat, its subagents MUST
appear in those lists.

#### Scenario: The Chat list

- **WHEN** a Run creates a subagent, and the owner reads the Chat list
- **THEN** the list does not hold the subagent

#### Scenario: The source Chat is deleted

- **WHEN** the owner deletes the source Chat
- **THEN** the Chat list holds its subagents, and a live Run of a subagent continues

### Requirement: Open clients follow a subagent and keep it out of the list

The live record of a subagent MUST reach the clients of its owner and MUST name the source Chat. A
client MUST NOT add such a record to a Chat list. When the source Chat is deleted, the live record MUST
no longer name it. The end of a Run that the owner did not start there MUST raise no "Reply ready"
notice, because the
source Chat gets the result.

#### Scenario: A subagent changes while two devices are open

- **WHEN** the title of a subagent changes, one device shows its page, and another device shows the Chat list
- **THEN** the page shows the new title, and the list gets no row

#### Scenario: Eight subagents complete

- **WHEN** eight subagents of a Chat complete while the owner looks at another Chat
- **THEN** the owner gets no notice for a subagent

#### Scenario: The owner sent a message in a subagent

- **WHEN** the owner sends a message in a subagent, opens another Chat, and the Run completes
- **THEN** the owner gets the notice of that Run

### Requirement: The owner lists the subagents of a Chat

`GET /api/v1/chats/:chatId/subagents` MUST return the newest 100 subagents of the Chat with their
title and the status of their latest Run. The Chat response of a subagent MUST name the source Chat.

#### Scenario: Another owner reads the list

- **WHEN** user B requests the subagents of a Chat of user A
- **THEN** the API answers 404

#### Scenario: The datastore refuses a foreign spawn record

- **WHEN** a transaction stores a Chat of user B with a source Chat of user A
- **THEN** the datastore refuses the row

### Requirement: Session details show the subagents

Session details MUST have a Subagents section for a Chat that has subagents. Each row MUST show the
title and the state of the subagent and MUST open it. The page of a subagent MUST link to the source
Chat.

#### Scenario: A subagent completes while the owner looks

- **WHEN** the section shows a running subagent and its Run ends
- **THEN** the row shows the new state without a reload

### Requirement: Forks and public shares carry no subagents

An owner fork, a shared fork, and a public share MUST NOT carry a spawn record. A fork of a subagent
MUST be an ordinary Chat.

#### Scenario: The owner forks a Chat with subagents

- **WHEN** the owner forks a Chat that has two subagents
- **THEN** the fork has no subagents, and the source Chat keeps both
