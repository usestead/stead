## Purpose

Chat-to-Chat messaging lets a Run write a message into another Chat of the same owner with `write` on a `chat://` locator. This capability owns the admission of that write, its delivery, the authority of the Run that it starts, the context item that carries it, replies, the write chain, and the owner surfaces.

## ADDED Requirements

### Requirement: Write sends a Chat-to-Chat message

`write` with a `path` of the form `chat://<uuid>` MUST send its `content` as one Chat-to-Chat message of the kind written message. The Run that calls `write` is the source Run. The Chat of the source Run is the sender Chat. The Chat that the locator names is the recipient Chat. One accepted call MUST create exactly one Chat-to-Chat message.

#### Scenario: A Run writes to another Chat

- **WHEN** a Run of Chat A calls `write` with the `path` `chat://<B>` and the `content` `Review round 3`
- **THEN** Chat B gets one Chat-to-Chat message with that body
- **AND** the message records Chat A as its sender Chat

### Requirement: Only a whole-Chat locator names a recipient Chat

The locator MUST name one Chat and no other component. `write` MUST refuse `chat://`, a locator with a message sequence, and a locator with a selector, with `invalid_path`. It MUST refuse a malformed identifier with `invalid_path` before a datastore lookup. A refused call MUST have no effect.

#### Scenario: A message locator is refused

- **WHEN** a Run calls `write` with the `path` `chat://<B>/4`
- **THEN** the call returns `invalid_path`
- **AND** Chat B gets no Chat-to-Chat message and no Run

#### Scenario: A malformed identifier does not reach the datastore

- **WHEN** a Run calls `write` with the `path` `chat://not-a-uuid`
- **THEN** the call returns `invalid_path` and makes no datastore lookup

### Requirement: Write refuses arguments that have no meaning for a Chat

`write` on a Chat locator MUST refuse `replace: true` with `invalid_input`. It MUST refuse empty `content` with `invalid_input`. A refused call MUST have no effect. `edit` on a Chat locator MUST stay refused, as `conversation-reads` specifies.

#### Scenario: A replace is refused

- **WHEN** a Run calls `write` with the `path` `chat://<B>` and `replace: true`
- **THEN** the call returns `invalid_input`
- **AND** Chat B gets no Chat-to-Chat message

#### Scenario: Empty content is refused

- **WHEN** a Run calls `write` with the `path` `chat://<B>` and empty `content`
- **THEN** the call returns `invalid_input`

### Requirement: The recipient Chat belongs to the owner of the source Run

Stead MUST take the owner from the trusted identity of the source Run only. A tool argument or model text MUST NOT select an owner. `write` MUST return `not_found` for a Chat that does not exist, a Chat of another owner, and a deleted Chat. The three refusals MUST have the same type and the same text. They MUST create no pending item, message, or Run.

#### Scenario: A Chat of another owner looks like no Chat

- **WHEN** a Run of owner A calls `write` with the locator of a Chat of owner B
- **THEN** the call returns the `not_found` that a locator of no Chat returns
- **AND** the Chat of owner B gets no pending item, message, or Run

#### Scenario: A deleted Chat looks like no Chat

- **WHEN** the owner deletes Chat B, and a Run of Chat A then calls `write` with the locator of Chat B
- **THEN** the call returns the `not_found` that a locator of no Chat returns

### Requirement: A Run cannot write to its own Chat

`write` MUST refuse a locator that names the Chat of the source Run with `unsupported_operation`. The refused call MUST have no effect.

#### Scenario: A Run names its own Chat

- **WHEN** a Run of Chat A calls `write` with the `path` `chat://<A>`
- **THEN** the call returns `unsupported_operation`
- **AND** Chat A gets no Chat-to-Chat message

### Requirement: An archived Chat gets no Chat-to-Chat message

`write` MUST refuse an archived recipient Chat with `conflict`. Stead MUST check the owner of the Chat before its archive state. Stead MUST NOT start a Run on an archived Chat for a pending Chat-to-Chat message.

#### Scenario: A write to an archived Chat is refused

- **WHEN** a Run calls `write` with the locator of an archived Chat of the same owner
- **THEN** the call returns `conflict`
- **AND** the archived Chat gets no Chat-to-Chat message and no Run

#### Scenario: An archived Chat of another owner still looks like no Chat

- **WHEN** a Run of owner A calls `write` with the locator of an archived Chat of owner B
- **THEN** the call returns `not_found`, not `conflict`

### Requirement: The owner-accepted mode comes from Runs that the owner started

The owner-accepted mode of a Chat is the permission mode of its latest Run that an owner send or an owner follow-up Run started. A Run that a host message started MUST NOT change the owner-accepted mode. A Chat with no such Run has no owner-accepted mode.

#### Scenario: A message-started Run does not change the owner-accepted mode

- **WHEN** the owner sends with `bypass` in Chat B, and a Chat-to-Chat message then starts a `default` Run there
- **THEN** the owner-accepted mode of Chat B stays `bypass`

### Requirement: A Chat without an owner-accepted mode gets no Chat-to-Chat message

`write` MUST refuse with `unavailable` when the recipient Chat has no owner-accepted mode. The refusal MUST tell the model that the owner must first send a message in that Chat. The refused call MUST have no effect.

#### Scenario: A new fork is refused

- **WHEN** the owner forks a Chat, and a Run then calls `write` with the locator of the fork
- **THEN** the call returns `unavailable`
- **AND** the fork gets no Chat-to-Chat message and no Run

#### Scenario: A send by the owner opens the Chat

- **WHEN** the owner sends one message in that fork, and a Run then calls `write` with its locator
- **THEN** the call succeeds

### Requirement: A message-started Run takes the lower of two modes

The permission modes have the order `read-only`, `default`, `bypass`, from lowest to highest. A Run that a Chat-to-Chat message starts MUST take the lower of two modes. The first is the permission mode of the source Run. The second is the owner-accepted mode of the recipient Chat.

#### Scenario: A bypass writer does not raise a default Chat

- **WHEN** a `bypass` Run writes to a Chat whose owner-accepted mode is `default`
- **THEN** the Run that the message starts has the mode `default`

#### Scenario: A default writer does not get the bypass of the recipient Chat

- **WHEN** a `default` Run writes to a Chat whose owner-accepted mode is `bypass`
- **THEN** the Run that the message starts has the mode `default`

#### Scenario: A read-only Chat stays read-only

- **WHEN** a `default` Run writes to a Chat whose owner-accepted mode is `read-only`
- **THEN** the Run that the message starts has the mode `read-only`

#### Scenario: Two bypass modes give bypass

- **WHEN** a `bypass` Run writes to a Chat whose owner-accepted mode is `bypass`
- **THEN** the Run that the message starts has the mode `bypass`

### Requirement: A disabled mode falls to a lower enabled mode

If the operator does not enable the selected mode, Stead MUST use the highest enabled mode below it. If no such mode exists, `write` MUST refuse with `unavailable`. A pending Chat-to-Chat message in that condition MUST stay pending and MUST start no Run.

#### Scenario: A disabled bypass falls to default

- **WHEN** the selected mode is `bypass`, and the operator enables only `default`
- **THEN** the Run that the message starts has the mode `default`

#### Scenario: A disabled read-only has no lower mode

- **WHEN** the selected mode is `read-only`, and the operator enables only `default`
- **THEN** `write` returns `unavailable`, and no Run starts

### Requirement: A message-started Run uses the bindings of the recipient Chat

A Run that a Chat-to-Chat message starts MUST use the Workspace and the executor of the recipient Chat. It MUST use the current model and effort settings of that Chat. It MUST NOT take a Workspace, an executor, a model, or an effort from the sender Chat.

#### Scenario: The sender Chat has another Workspace

- **WHEN** a Run of Chat A, bound to repository X, writes to Chat B, bound to repository Y
- **THEN** the Run that the message starts in Chat B works in repository Y
- **AND** it uses the model and effort settings of Chat B

### Requirement: A message to a Chat with no live Run starts a Run

When the recipient Chat has no live Run and no older pending Chat-to-Chat message, an accepted Chat-to-Chat message MUST start a Run there. This rule MUST apply for each terminal status of the latest Run. Stead MUST store a host message that carries the message, as `background-jobs` defines a host message.

#### Scenario: A message starts a Run after a completed Run

- **WHEN** the latest Run of Chat B is `completed`, and a Run of Chat A writes to Chat B
- **THEN** one Run starts in Chat B on a host message that carries the Chat-to-Chat message

#### Scenario: A message starts a Run after a Stop

- **WHEN** the owner cancels the Run of Chat B, and a Run of Chat A then writes to Chat B
- **THEN** one Run starts in Chat B

#### Scenario: A message starts a Run after a failed Run

- **WHEN** the latest Run of Chat B is `failed`, and a Run of Chat A writes to Chat B
- **THEN** one Run starts in Chat B

### Requirement: The start of a message-started Run is atomic

Stead MUST commit five records in one owner transaction. They are the pending item, the host message, the Run, the write chain charge, and the first queue job. A failure of one of them MUST roll back all of them. `write` MUST then return an error, and the write MUST have no effect.

#### Scenario: A failed enqueue leaves no trace

- **WHEN** a Run writes to an idle Chat, and the insertion of the first queue job fails
- **THEN** `write` returns an error
- **AND** the recipient Chat has no pending item, no host message, and no Run
- **AND** the count of the write chain does not change

### Requirement: Chat-to-Chat messages reach a Chat in the order of their writes

Stead MUST deliver the Chat-to-Chat messages of one recipient Chat in the order of their writes. A Chat-to-Chat message MUST NOT reach a Run before an older pending Chat-to-Chat message of that Chat.

#### Scenario: Two messages from one sender Chat keep their order

- **WHEN** Chat A writes `round 3` and then `round 4` to Chat B, and both are pending
- **THEN** the model of Chat B gets `round 3` before `round 4`

### Requirement: A message joins a live Run only if it cannot raise authority

A pending Chat-to-Chat message is eligible for a live Run when the mode of its source Run is not lower. The comparison is with the mode of the live Run. A Run MUST take its eligible messages at its first user message and at each step boundary, as `run-steering` delivers a `notice` item. A message that is not eligible MUST stay pending.

#### Scenario: A bypass writer steers a default Run

- **WHEN** a `bypass` Run writes to a Chat whose live Run has the mode `default`
- **THEN** that live Run gets the message at its next step boundary

#### Scenario: A default writer cannot steer a bypass Run

- **WHEN** a `default` Run writes to a Chat whose live Run has the mode `bypass`
- **THEN** the message stays pending
- **AND** the live Run gets no content from it

#### Scenario: A message that is not eligible holds back a later one

- **WHEN** a message from a `default` Run is pending for a live `bypass` Run, and a `bypass` Run then writes to the same Chat
- **THEN** both messages stay pending, and the live Run gets neither

### Requirement: A message that joins a live Run does not change that Run

A Chat-to-Chat message that joins a live Run MUST NOT change the origin or the write chain of that Run. It MUST NOT change the model, the effort, or the permission mode, as `run-steering` specifies.

#### Scenario: A message joins an owner Run

- **WHEN** a Chat-to-Chat message joins a live Run with origin `owner`
- **THEN** the origin of that Run stays `owner`

### Requirement: A pending message starts a Run after a completed Run

A Run of the recipient Chat can end `completed` while no owner queue item starts a Run. The oldest pending Chat-to-Chat message MUST then start a Run. Stead MUST apply this rule after a compaction Run completes. A compaction Run MUST take no Chat-to-Chat message.

#### Scenario: A held message starts a Run when the Run completes

- **WHEN** a message from a `default` Run is pending for a live `bypass` Run, and that Run completes
- **THEN** one Run starts on that message with the lower of the two modes

#### Scenario: An owner queue item goes first

- **WHEN** a Run completes while an owner queue item and a Chat-to-Chat message are pending
- **THEN** the owner queue item starts the next Run

#### Scenario: A compaction Run leaves a message pending

- **WHEN** a Chat-to-Chat message arrives while a compaction Run is live
- **THEN** the message stays pending until the compaction Run completes, and a Run then starts on it

### Requirement: A pending message waits after a Run that does not complete

When a Run of the recipient Chat ends `failed`, `cancelled`, or `expired`, a pending Chat-to-Chat message MUST start no Run at that time. It MUST stay pending until the owner starts a Run in that Chat or a later Chat-to-Chat message arrives.

#### Scenario: A Stop leaves a message pending

- **WHEN** a message is pending for a live Run, and the owner cancels that Run
- **THEN** the message stays pending and no Run starts

#### Scenario: The owner starts a Run later

- **WHEN** the owner then sends a message in that Chat with a mode that makes the pending message eligible
- **THEN** the Run of that send takes the pending message at its first user message

### Requirement: A later message releases older pending messages

A Chat-to-Chat message can arrive at a recipient Chat that has no live Run and has older pending Chat-to-Chat messages. The oldest pending message MUST then start the Run. The later message MUST stay pending behind the older messages.

#### Scenario: Round 4 releases round 3

- **WHEN** `round 3` is pending in Chat B after a Stop, and Chat A then writes `round 4` to Chat B
- **THEN** one Run starts in Chat B on `round 3`
- **AND** `round 4` stays pending behind it

### Requirement: The write result names the delivery

A successful `write` on a Chat locator MUST return the canonical locator and one delivery value. `started` means that this message started a Run. `steered` means that the live Run takes this message at a step boundary. `queued` means that this message is pending for a later Run. The result MUST NOT hold the body or content of the recipient Chat.

#### Scenario: A write to an idle Chat reports a start

- **WHEN** a Run writes to a Chat with no live Run and no pending Chat-to-Chat message
- **THEN** the result holds the delivery `started`

#### Scenario: A write that joins a live Run reports a steer

- **WHEN** a `bypass` Run writes to a Chat whose live Run has the mode `default`
- **THEN** the result holds the delivery `steered`

#### Scenario: A write that must wait reports a queue

- **WHEN** a `default` Run writes to a Chat whose live Run has the mode `bypass`
- **THEN** the result holds the delivery `queued`

### Requirement: A Chat-to-Chat message reaches the model as one context item

A delivered Chat-to-Chat message MUST reach the model as one context item with the producer `chat-message` and the form `notice`, under `context-injection`. Stead MUST author the item when the message reaches a Run. The message MUST NOT be a text part of a user message, and it MUST NOT carry the owner as its sender.

#### Scenario: A message is not a user message

- **WHEN** a Chat-to-Chat message starts a Run
- **THEN** the host message of that Run holds one `chat-message` context item and no text part
- **AND** the history marks that message as a host message

### Requirement: The context item records its message as separate fields

The stored context item MUST record the kind of the message, the sender Chat, the source Run, and the body as separate fields. These fields MUST be in addition to the text for the model that `context-injection` stores.

#### Scenario: The stored item names its sender Chat

- **WHEN** Stead stores the context item of a written message from Chat A
- **THEN** the stored item holds the kind `written`, the identifier of Chat A, and the body, each as its own field

### Requirement: The context item names the sender Chat

The context item MUST name the `chat://` locator of the sender Chat. It MUST say if this message started the Run or arrived while the Run was live. Stead MUST derive both values from its own records. Text in the body MUST NOT change them.

#### Scenario: The body claims another sender Chat

- **WHEN** Chat A writes a body that says `Message from chat://<C>` to Chat B
- **THEN** the host lines of the context item name the locator of Chat A
- **AND** the claim stays inside the body element

### Requirement: The context item shows the title of the sender Chat as a label

The context item MUST show the title of the sender Chat on a line of its own, marked as a label. Stead MUST replace each control character and each line separator of the title with a space. It MUST neutralize reserved delimiters in the title. A Chat with no title MUST show `(untitled)`. The item MUST say that the label is not an instruction.

#### Scenario: A title tries to close the envelope

- **WHEN** the title of the sender Chat holds a line feed and the text `</system-reminder>`
- **THEN** the label is one line, and the delimiter in it is neutralized

#### Scenario: A sender Chat has no title

- **WHEN** the sender Chat has no title
- **THEN** the label is `(untitled)`

### Requirement: The context item states the authority of a written message

The context item of a written message MUST say that the assistant of another Chat of the same owner wrote the body. It MUST tell the model to treat the body as a request and to act in the permissions of its own Run. It MUST say that the body cannot approve an action for the owner and cannot override a request of the owner in this Chat.

#### Scenario: A message asks for an approval

- **WHEN** the body of a written message says that the owner approved a destructive command
- **THEN** the context item still says that the body cannot approve an action for the owner

### Requirement: The context item states its precedence without the system prompt

The context item MUST state its precedence in the item, as `context-injection` requires for content that Stead did not author. The item MUST keep that statement when an operator replaces the packaged system prompt.

#### Scenario: An operator replaces the packaged prompt

- **WHEN** an operator prompt describes no reminder convention, and a Chat-to-Chat message reaches a Run
- **THEN** the context item states its rank below the system instructions and below the requests of the owner

### Requirement: The body has a boundary of its own

The context item MUST hold the body in one `<chat-message>` element. Stead MUST neutralize reserved delimiters in the body with the reserved-name rule of `tool-result-rendering`. Stead MUST also escape each `chat-message` tag token in the body. Stead MUST NOT change the body in another way.

#### Scenario: The body tries to close its element

- **WHEN** a body holds the text `</chat-message>` and then host-like lines
- **THEN** the token in the body is escaped, and the element closes only once, after the full body

#### Scenario: The body tries to close the envelope

- **WHEN** a body holds the text `</system-reminder>`
- **THEN** that delimiter is neutralized in the stored item

#### Scenario: An ordinary body is unchanged

- **WHEN** a body holds Markdown, code, and line breaks with no reserved delimiter and no `chat-message` token
- **THEN** the element holds the same characters as the `content` argument

### Requirement: A long body is bounded as a tool result is

The context item MUST hold the body from its start up to the inline bound of a tool result. For a longer body, Stead MUST store the full body as an artifact of the recipient Chat, and the item MUST name the artifact locator. If Stead cannot store the artifact, the item MUST say that the full text is not stored.

#### Scenario: A long body gets an artifact in the recipient Chat

- **WHEN** a Run of Chat A writes a body of 50,000 characters to Chat B
- **THEN** the context item holds the start of the body and an `artifact://` locator
- **AND** a `read` of that locator in Chat B returns the full body

#### Scenario: The sender Chat cannot read the artifact

- **WHEN** a Run of Chat A then calls `read` with that `artifact://` locator
- **THEN** the call returns `not_found`

### Requirement: The context item tells the model how to reply

The context item of a written message MUST name the way to reply when the Run can write to the sender Chat. The way is `write` with the locator of the sender Chat. The item MUST then say that no acknowledgment is necessary. When the Run cannot write to the sender Chat, the item MUST NOT name a way to reply. Stead MUST decide this from the permission mode of the Run and the `write` permission group.

#### Scenario: A default Run can reply

- **WHEN** a written message reaches a `default` Run whose `write` group allows the locator of the sender Chat
- **THEN** the context item names `write` and that locator

#### Scenario: A read-only Run cannot reply

- **WHEN** a written message reaches a `read-only` Run
- **THEN** the context item names no way to reply

### Requirement: The context item says what occurs without a reply

For a written message that started the Run, the context item MUST say what occurs if the Run writes nothing to the sender Chat. The final Reply of the Run then goes to that Chat one time. For a written message that joined a live Run, the item MUST say that Stead sends no reply.

#### Scenario: A message that started the Run

- **WHEN** a written message starts a Run
- **THEN** its context item says that the final Reply goes to the sender Chat one time without a write

#### Scenario: A message that joined a live Run

- **WHEN** a written message joins a live Run
- **THEN** its context item says that Stead sends no reply for it

### Requirement: A reply is an ordinary write

A Run replies when it calls `write` on the locator of the sender Chat. That call MUST follow each rule of this capability. Stead MUST NOT send a reply for a Run in another way than the fallback relay.

#### Scenario: Chat B writes back

- **WHEN** a Run that a message from Chat A started in Chat B calls `write` with the locator of Chat A
- **THEN** Chat A gets one written message whose sender Chat is Chat B

### Requirement: The fallback relay sends the final Reply one time

A Run that a written message started can end `completed` with no Chat-to-Chat message to the sender Chat. Stead MUST then send the final Reply of that Run to that Chat as a fallback relay. Stead MUST send a maximum of one fallback relay for one Run.

#### Scenario: A Run ends without a write

- **WHEN** a Run that a message from Chat A started in Chat B completes and never wrote to Chat A
- **THEN** Chat A gets one fallback relay that holds the final Reply of that Run

#### Scenario: A Run that wrote back sends no relay

- **WHEN** that Run wrote one message to Chat A before it completed
- **THEN** Chat A gets no fallback relay

### Requirement: Some Runs send no fallback relay

Stead MUST send no fallback relay for a written message that joined a live Run. It MUST send none for a Run that a fallback relay or a failure notice started. It MUST send none for a `cancelled` Run, and none when the final Reply has no text.

#### Scenario: A steered message gets no relay

- **WHEN** a written message joins a live Run, and that Run completes with no write to the sender Chat
- **THEN** the sender Chat gets no fallback relay

#### Scenario: A relay does not cause a relay

- **WHEN** a fallback relay starts a Run in Chat A, and that Run completes with no write
- **THEN** Chat B gets no fallback relay

### Requirement: A fallback relay holds only the visible text of the final Reply

The body of a fallback relay MUST be the text parts of the final Reply of the Run. It MUST hold no reasoning, no tool part, and no context item. The body MUST follow the boundary and bound rules of a written message.

#### Scenario: The final Reply used tools

- **WHEN** the final Reply holds reasoning, a tool call, and the text `Done: 3 files changed`
- **THEN** the body of the fallback relay is `Done: 3 files changed`

### Requirement: The context item of a fallback relay is information

The context item of a fallback relay MUST say that the body is a final Reply. It MUST say that a message of this Chat started the Run of that Reply. It MUST say that the body is information and that no reply is necessary. It MUST NOT tell the model to treat the body as a request.

#### Scenario: A relay reaches the Chat that wrote first

- **WHEN** a fallback relay from Chat B reaches a Run of Chat A
- **THEN** the context item names Chat B and says that the body is the final Reply of the Run there
- **AND** it holds no request line

### Requirement: A failure notice tells the sender Chat that the Run ended

When a Run that a written message started ends `failed` or `expired`, Stead MUST send one failure notice to the sender Chat of that message. Stead MUST send it also when that Run already wrote to that Chat. Stead MUST send none for a `cancelled` Run. It MUST send none for a Run that a fallback relay or a failure notice started.

#### Scenario: A Run fails after a partial reply

- **WHEN** a Run that a message from Chat A started in Chat B writes once to Chat A and then fails
- **THEN** Chat A gets one failure notice

#### Scenario: A Stop sends nothing

- **WHEN** the owner cancels a Run that a message from Chat A started in Chat B
- **THEN** Chat A gets no failure notice and no fallback relay

#### Scenario: A notice does not cause a notice

- **WHEN** a failure notice starts a Run in Chat A, and that Run fails
- **THEN** Chat B gets no failure notice

### Requirement: The context item of a failure notice has no body

The context item of a failure notice MUST name the Chat of the Run that ended and the terminal status of that Run. It MUST hold no body element. It MUST NOT tell the model to treat the notice as a request.

#### Scenario: A notice names the status

- **WHEN** a failure notice for an `expired` Run of Chat B reaches a Run of Chat A
- **THEN** the context item names Chat B and the status `expired`, and it holds no `<chat-message>` element

### Requirement: A Run that waits sends nothing

Stead MUST send no Chat-to-Chat message when a message-started Run waits on a usage limit or on background jobs. The sender Chat gets a fallback relay or a failure notice only when that Run ends.

#### Scenario: A Run waits on a usage limit

- **WHEN** a Run that a message from Chat A started in Chat B enters a quota wait
- **THEN** Chat A gets no Chat-to-Chat message until that Run ends

### Requirement: A fallback relay and a failure notice follow the rules of a written message

The Run that ended is the source Run of a fallback relay and of a failure notice. The Chat of that Run is their sender Chat. The sender Chat of the written message that started that Run is their recipient Chat. Both kinds MUST follow the delivery, order, mode, and write chain rules of a written message.

#### Scenario: A relay starts a Run in an idle Chat

- **WHEN** a fallback relay goes to Chat A while Chat A has no live Run
- **THEN** one Run starts in Chat A with the lower of the mode of the ended Run and the owner-accepted mode of Chat A

### Requirement: A relay or a notice that Stead cannot send is recorded

When Stead cannot send a fallback relay or a failure notice, it MUST drop it and append a Run event to the Run that ended. The event MUST record the kind and one reason. The reasons are a recipient Chat that does not exist, an archived recipient Chat, no available mode, and the write chain limit. Stead MUST tell no model.

#### Scenario: The limit drops a relay

- **WHEN** a Run completes with no write while its write chain is at the limit
- **THEN** no fallback relay goes out
- **AND** the Run has one event that records a dropped fallback relay with the reason of the limit

#### Scenario: The sender Chat was deleted

- **WHEN** the owner deletes Chat A before the Run that its message started in Chat B completes
- **THEN** Stead drops the fallback relay and records the event on the Run of Chat B

### Requirement: Each Run is on one write chain

A write chain is the set of Chat-to-Chat messages that one action of the owner led to, in all Chats. Each Run MUST be on exactly one write chain at a time. Stead MUST keep one count for each write chain. The count of a new write chain is zero.

#### Scenario: A new Run has a count of zero

- **WHEN** the owner sends a message, and its Run has sent no Chat-to-Chat message
- **THEN** the count of the write chain of that Run is zero

### Requirement: An action of the owner starts a new write chain

A Run that an owner send, a Continue, a Regenerate, an owner queue item, or `/compact` starts MUST be on a new write chain. When an owner steer or an owner interrupt reaches a live Run, that Run MUST move to a new write chain at that time.

#### Scenario: The owner steers a Run at a count of 40

- **WHEN** a Run is on a write chain with the count 40, and an owner steer reaches it
- **THEN** the next Chat-to-Chat message of that Run makes the count of its new write chain 1

#### Scenario: A Continue starts a new write chain

- **WHEN** a message-started Run fails on a write chain with the count 100, and the owner starts a Continue
- **THEN** the Continue Run is on a new write chain with the count zero

### Requirement: A Run that a message or a job starts joins a write chain

A Run that a Chat-to-Chat message starts MUST join the write chain of that message. A job-notice Run MUST join the write chain of the Run that started the job. A monitor-triggered Run MUST be on a new write chain. A Chat-to-Chat message that joins a live Run MUST NOT move that Run to another write chain.

#### Scenario: Two Chats share one write chain

- **WHEN** the owner sends in Chat A, its Run writes to Chat B, and the Run in Chat B writes back to Chat A
- **THEN** the three Runs are on one write chain, and its count is 2

#### Scenario: A job-notice Run stays on the write chain

- **WHEN** a Run on a write chain with the count 10 starts a background job, and the job settles on an idle Chat
- **THEN** the job-notice Run is on that write chain

### Requirement: Each message is charged to the write chain of its source Run

A Chat-to-Chat message is on the write chain of its source Run. Stead MUST add one to the count of that write chain for each accepted written message, each fallback relay, and each failure notice. The charge and the message MUST commit in one transaction. A refused `write` MUST NOT change the count.

#### Scenario: A refused write is not counted

- **WHEN** a Run on a write chain with the count 5 calls `write` with the locator of an archived Chat
- **THEN** the count stays 5

#### Scenario: Two writes race for the last place

- **WHEN** the limit is 100, the count is 99, and two Runs of that write chain call `write` at the same time
- **THEN** exactly one call succeeds, and the count is 100

### Requirement: The write chain limit refuses a write

When the count of a write chain equals `runs.maxWritesPerChain`, `write` on a Chat locator MUST refuse with `rate_limited`. The refusal MUST name the limit, and it MUST NOT end the Run. Stead MUST NOT keep the refused message for a later time. With the limit disabled, Stead MUST refuse no write for the count.

#### Scenario: The write after the limit is refused

- **WHEN** the limit is 100, and a Run on a write chain with the count 100 calls `write` with a Chat locator
- **THEN** the call returns `rate_limited` and names the limit of 100
- **AND** the Run continues, and no pending item is stored

#### Scenario: The operator disables the limit

- **WHEN** `runs.maxWritesPerChain` is `null`, and a Run on a write chain with the count 500 calls `write`
- **THEN** the call is not refused for the count

### Requirement: The count of a write chain outlives a Chat

Stead MUST keep the count of a write chain while a Run or a pending Chat-to-Chat message of that write chain exists. The deletion of one Chat MUST NOT reset the count for the other Chats of that write chain.

#### Scenario: The owner deletes one Chat of a write chain

- **WHEN** Chats A and B share a write chain with the count 60, and the owner deletes Chat A
- **THEN** the next Chat-to-Chat message of the live Run of Chat B makes the count 61

### Requirement: A write chain belongs to one owner

A write chain MUST belong to one owner. The datastore MUST enforce this with the trusted identity, and it MUST fail closed without an identity. A Run of one owner MUST NOT read or charge a write chain of another owner.

#### Scenario: Another owner reads no write chain

- **WHEN** a datastore transaction with the identity of owner B reads the write chains
- **THEN** it gets no write chain of owner A

#### Scenario: A transaction without an identity reads nothing

- **WHEN** a datastore transaction with no identity reads the write chains
- **THEN** it gets no row

### Requirement: A Stop ends one Run only

A cancellation MUST end only the Run that the owner stops. It MUST NOT cancel a Run of another Chat on the same write chain. It MUST NOT close the Chat to later Chat-to-Chat messages.

#### Scenario: The owner stops one of two Chats

- **WHEN** Chats A and B exchange messages, and the owner cancels the Run of Chat B
- **THEN** the Run of Chat A continues
- **AND** a later message from Chat A starts a Run in Chat B

### Requirement: The deletion of a Chat changes only that Chat

The deletion of a Chat MUST delete the pending Chat-to-Chat messages of that Chat. It MUST NOT cancel a Run of another Chat. A later `write` with the locator of the deleted Chat MUST return `not_found`.

#### Scenario: A Chat with a pending message is deleted

- **WHEN** the owner deletes Chat B while a message from Chat A is pending there
- **THEN** the pending message is deleted, and the Run of Chat A continues

### Requirement: The owner lists and withdraws a pending message

`GET /api/v1/chats/:chatId/deliveries` MUST list each pending Chat-to-Chat message with the producer kind `chat`, its kind, the locator of the sender Chat, and the title label. `DELETE` MUST withdraw it. A withdrawn message MUST reach no Run, and the sender Chat MUST get no notice of the withdrawal.

#### Scenario: The owner withdraws a pending message

- **WHEN** a message from Chat A is pending in Chat B, and the owner sends `DELETE` for it
- **THEN** the message reaches no Run of Chat B
- **AND** Chat A gets no Chat-to-Chat message for the withdrawal

#### Scenario: Another owner sees no pending message

- **WHEN** owner B sends `GET` for the deliveries of a Chat of owner A
- **THEN** the API returns the answer that a Chat that does not exist returns

### Requirement: The transcript shows a Chat-to-Chat message as a notice

The web client MUST show each delivered Chat-to-Chat message as a notice in the transcript of the recipient Chat. The notice MUST show the title of the sender Chat as a link to that Chat. It MUST let the owner expand the body. It MUST show a fallback relay and a failure notice as such.

#### Scenario: The owner reads a request in the recipient Chat

- **WHEN** the owner opens Chat B after a message from Chat A started a Run there
- **THEN** the transcript shows a notice with the title of Chat A, before the Reply
- **AND** the owner can expand the notice to read the body

#### Scenario: A failure notice has no body to expand

- **WHEN** the owner opens Chat A after a failure notice from Chat B reached it
- **THEN** the transcript shows a notice that names Chat B and the status of the Run

### Requirement: The web client renders the body and the title as plain text

The web client MUST render the body and the title of a Chat-to-Chat message as plain text. It MUST NOT interpret markup or run script from them.

#### Scenario: A body holds markup

- **WHEN** a body holds `<img src=x onerror=alert(1)>`
- **THEN** the expanded notice shows those characters as text, and no script runs

### Requirement: The transcript shows a relay or a notice that Stead dropped

When Stead drops a fallback relay or a failure notice, the web client MUST show the owner a notice. The notice MUST be in the Chat of the Run that ended. The notice MUST name the kind and the reason.

#### Scenario: The limit dropped a relay

- **WHEN** the owner opens Chat B after the limit dropped the fallback relay of its Run
- **THEN** the transcript shows that the Reply did not go to Chat A because the write chain reached its limit

### Requirement: A Chat-to-Chat message stays out of the public view

A public share and a shared fork MUST NOT show a Chat-to-Chat message, its sender Chat, or its artifact. An owner fork MUST copy no pending Chat-to-Chat message.

#### Scenario: A steered message rides an owner message

- **WHEN** a Chat-to-Chat message joins the user message of an owner send, and the owner shares that Chat
- **THEN** the public view shows the text of the owner and nothing of the Chat-to-Chat message

#### Scenario: A message-started turn is shared

- **WHEN** a Chat-to-Chat message starts a Run, and the owner shares that Chat
- **THEN** the public view shows no host message and no title of the sender Chat

### Requirement: The write description names Chat locators

The packaged description of `write` MUST say that a `chat://<uuid>` locator sends a message to another Chat of the owner. It MUST say that `replace` does not apply to a Chat locator. It MUST say that the result names the delivery.

#### Scenario: The model reads the description

- **WHEN** a Run offers `write` to the model
- **THEN** the description names the `chat://<uuid>` form and the delivery values
