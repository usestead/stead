## Purpose

An owner can send messages to Stead from their own Telegram account and get the results there. This
capability owns the bot connection, the link between a Telegram account and an owner, the messages in
both directions, and the settings of the owner.

## ADDED Requirements

### Requirement: The operator configures one bot

`channels.telegram.token` MUST turn the channel on. Without it, Stead MUST send no request to Telegram,
MUST report the channel as not available, and MUST offer no link. `channels.telegram.apiOrigin`
can name another Bot API server. The default MUST be `https://api.telegram.org`.

#### Scenario: No token

- **WHEN** the configuration has no `channels.telegram` entry
- **THEN** no request goes to Telegram, and Settings says that the installation has no bot

#### Scenario: The bot did not answer yet

- **WHEN** a token is configured, and Stead has not reached Telegram since
- **THEN** Settings says that the channel is not ready, and it offers no link

### Requirement: The token is never shown

Stead MUST NOT put the bot token in a log, an error, an owner response, a trace, or model context. This
rule MUST also hold for a failed request, whose URL contains the token.

#### Scenario: A request fails

- **WHEN** Telegram refuses a connection
- **THEN** the log names the method and the kind of failure, and it holds no part of the token

#### Scenario: Error reporting is on

- **WHEN** Sentry is configured, and Stead polls Telegram
- **THEN** no span, breadcrumb, or event holds a part of the token

### Requirement: One process handles the updates of a bot

Stead MUST read updates with `getUpdates`, and only updates of the kind `message`. Of two processes that
hold updates of one bot, only one MUST be able to store an effect. After the process that polls stops,
another MUST continue within five minutes.

#### Scenario: Two processes

- **WHEN** two processes run with the same configuration
- **THEN** each update has its effect one time

#### Scenario: A process comes back late

- **WHEN** a process holds updates while another process already handled them
- **THEN** its first write is refused, and it stores nothing

### Requirement: An update has its effect one time

Stead MUST store the effect of an update and its confirmation in one transaction. A Run that
a message starts MUST be enqueued in that transaction. A message that waits for a live Run MUST be stored as
a pending item in it.

#### Scenario: A process stops before the commit

- **WHEN** a process stops while it handles an update
- **THEN** the next poll handles that update, and the Chat gets one message and one Run

#### Scenario: A process stops after the commit

- **WHEN** a process stops after that transaction, and Telegram sends the update again
- **THEN** no second message is stored, and the Run executes

#### Scenario: Update ids restart

- **WHEN** Telegram sends an update with a lower id than the last one after a quiet week
- **THEN** Stead handles it

#### Scenario: Update ids restart while Stead is stopped

- **WHEN** Stead stops before it confirms an update, and starts again after a week in which the ids restarted
- **THEN** Stead handles the next update

### Requirement: One update cannot block the bot

Stead MUST NOT wait for an answer of the bot before it handles the next update of the same poll. When an update fails three
times while the datastore works, Stead MUST log the kind of the failure and MUST move past the update. The
bot MUST then tell a linked owner that the message was not accepted.

#### Scenario: An update that Stead refuses

- **WHEN** a message cannot start a Run because no model is configured
- **THEN** the bot says so, and the next update is handled

#### Scenario: An answer fails

- **WHEN** Telegram refuses an answer because the account blocked the bot
- **THEN** the next update is handled

#### Scenario: An update that always fails

- **WHEN** the handling of an update fails three times
- **THEN** the updates after it are handled, and the bot says that this message was not accepted

### Requirement: The owner links their Telegram account

An owner MUST start the link in Stead. Stead MUST give the owner a `t.me` link with a random code. The
code MUST expire after 10 minutes, MUST work one time, and MUST be stored as a hash. A new code MUST
replace the last one. The bot MUST confirm the link with the email address of the Stead account, or its
name without one, and the command `/unlink`.

#### Scenario: The owner opens the link

- **WHEN** the owner presses Start in Telegram with a code that is valid
- **THEN** the Telegram account is linked to that owner, and the bot names the Stead account

#### Scenario: An old code

- **WHEN** a Telegram account without a link sends `/start` with a used or expired code
- **THEN** nothing is linked, and the bot says to get a new link in Stead

#### Scenario: Start again

- **WHEN** a linked account sends `/start` again
- **THEN** the link stays, and the bot names the Stead account

### Requirement: One Telegram account has one owner

A Telegram account MUST be linked to at most one owner, and an owner MUST have at most one Telegram
account. A new link of an owner MUST replace the last one. Stead MUST refuse an account that another
owner has linked.

#### Scenario: The account of another owner

- **WHEN** user B opens a link with a Telegram account that is linked to user A
- **THEN** the account stays linked to user A, user B keeps the link they had, or none, and the bot names `/unlink`

### Requirement: An account without a link starts nothing

A message from a Telegram account without a link MUST store nothing and start nothing, unless it is
`/start` with a valid code. The bot MUST answer only `/start` with a code from such an account. Stead MUST
ignore each update that does not come from a private chat.

#### Scenario: A stranger writes

- **WHEN** an account without a link sends `delete my files`
- **THEN** no Chat, message, or Run is created, and the bot sends no answer

#### Scenario: A group

- **WHEN** the bot is in a group, and a linked owner writes there
- **THEN** Stead ignores the message

### Requirement: A text message is an owner send

A text message from a linked account MUST be an owner send in the current Chat of the link. With a live
Run, it MUST be a steer, unless that Run has more authority than the send. Without a current Chat, or when that Chat is archived or deleted, the message
MUST start a new Chat, which becomes the current one.

#### Scenario: The first message

- **WHEN** a linked owner sends `What changed today?` and has no current Chat
- **THEN** a new Chat holds that message, and a Run starts

#### Scenario: A message during a Run

- **WHEN** a linked owner sends a message while a Run of the current Chat is live, and that Run has no more authority than the send
- **THEN** the message reaches that Run at its next step boundary

#### Scenario: The current Chat is archived

- **WHEN** the owner archives the current Chat in the web client and then sends a message in Telegram
- **THEN** a new Chat holds that message, and the archived Chat does not change

### Requirement: The bot has three commands

`/start` MUST handle a link. `/new` MUST clear the current Chat, and text after it MUST be the first
message of a new Chat. `/unlink` MUST remove the link. For `/compact`, `/rename`, and a message that is
only an unknown command, the bot MUST name these three, and Stead MUST store nothing.

#### Scenario: The owner asks for a new Chat

- **WHEN** a linked owner sends `/new` and then `Hello`
- **THEN** `Hello` starts a new Chat

#### Scenario: A new Chat with text

- **WHEN** a linked owner sends `/new Plan the week`
- **THEN** a new Chat starts with the message `Plan the week`

#### Scenario: A command of the web client

- **WHEN** a linked owner sends `/compact`
- **THEN** the bot names its commands, and the Chat does not change

#### Scenario: A message that starts with a path

- **WHEN** a linked owner sends `/home/leo/app does not start`
- **THEN** the text is an owner send

#### Scenario: The account removes the link

- **WHEN** a linked account sends `/unlink` and then `Hello`
- **THEN** the bot confirms the removal, and `Hello` starts nothing

### Requirement: A message that is not text gets an answer

For a message without text from a linked account, the bot MUST say that it reads text only. Stead MUST
store nothing for it.

#### Scenario: A photo

- **WHEN** a linked owner sends a photo
- **THEN** the bot says that it reads text only, and no Run starts

### Requirement: A message from Telegram starts no work with the mode bypass

The permission mode of a send from Telegram MUST be `default`, which each configuration enables. A live Run with more authority than the send MUST NOT take the message. Stead MUST store the message as a
queue item, and the bot MUST say that it waits. In the web client, the signed-in
owner can still steer or interrupt with that item, and can Regenerate or Continue its turn in another mode.

#### Scenario: The operator enables each mode

- **WHEN** the operator enables `default`, `read-only`, and `bypass`, and a linked owner sends a message that starts a Run
- **THEN** the Run has the mode `default`

#### Scenario: A bypass Run is live

- **WHEN** a Run with the mode `bypass` is live in the current Chat, and a message comes from Telegram
- **THEN** that Run does not get the message
- **AND** after that Run completes, the message starts a Run with the mode `default`

#### Scenario: The owner steers with a waiting message

- **WHEN** a message from Telegram waits behind a `bypass` Run, and the owner chooses "Steer now" on it in the web client
- **THEN** that Run takes the message, because the signed-in owner decided it

### Requirement: The replies of a Run return to Telegram

When a Run ends `completed`, the bot MUST send the visible text of its final reply. Before it, the bot
MUST send each earlier reply of that Run that is complete and ends with text, in order. This rule MUST
hold only when the newest owner send of that Chat came from Telegram at the end of the Run. It MUST also hold for a Run that a
background job, a monitor, or a Chat-to-Chat message started.

#### Scenario: A reply

- **WHEN** the Run of a Telegram message ends `completed`
- **THEN** the owner gets its reply in Telegram, also when that message started the Chat

#### Scenario: A steer from Telegram

- **WHEN** the owner sends a second message in Telegram during the Run, and the Run takes it
- **THEN** the owner gets the replies of that Run in Telegram

#### Scenario: A second question during the answer

- **WHEN** the owner sends a second question while the Run writes the answer to the first
- **THEN** both answers arrive, in order

#### Scenario: A steer between two steps

- **WHEN** a steer closes a reply that ends with a tool call, and the Run then gives its final reply
- **THEN** only the final reply arrives

#### Scenario: A failover during the answer

- **WHEN** a model request fails in the middle of the answer, and another model answers
- **THEN** only the complete answer arrives

#### Scenario: A background job ends later

- **WHEN** that Run started a background job, and the job notice starts another Run an hour later
- **THEN** the owner gets the reply of that Run too

#### Scenario: The owner moved to the web client

- **WHEN** the owner sends the next message in the web client
- **THEN** the bot sends no reply of its Run

#### Scenario: A Run of the last Chat

- **WHEN** the owner sends `/new` while a Run is live, and that Run then ends `completed`
- **THEN** the reply arrives and starts with the title of its Chat, or with `Another Chat` while it has none

### Requirement: A failed Run sends a notice

When such a Run ends `failed` or `expired`, the bot MUST send one fixed sentence. The sentence MUST NOT
hold the error. For a `cancelled` Run and for a compaction Run, the bot MUST send nothing.

#### Scenario: The provider fails

- **WHEN** the Run of a Telegram message ends `failed`
- **THEN** the owner gets one sentence that says so and points to Stead

### Requirement: A long reply is divided

Text above 4,096 UTF-16 units MUST arrive as several messages in order. For one Run, the bot MUST send at
most five. Above that, it MUST leave out earlier replies first. When it cuts the final reply, the last
message MUST say that the rest is in Stead. When Telegram limits the rate, the bot MUST wait at least the
time that Telegram names. A failure or a crash MUST repeat at most one part.

#### Scenario: A reply of 6,000 characters

- **WHEN** a reply has 6,000 characters
- **THEN** two messages hold the complete text in order

#### Scenario: The third part fails

- **WHEN** the third part of a reply gets a rate limit
- **THEN** the third part is sent after the wait, and the first two are not sent again

#### Scenario: A process stops between two parts

- **WHEN** a process stops after it sent a part and enqueued the next one
- **THEN** that part can arrive two times, and each later part arrives one time

#### Scenario: The owner replaces the reply while its parts go out

- **WHEN** two of four parts are sent, and the owner then chooses Regenerate in the web client
- **THEN** one message says that the reply was replaced, and no later part of it arrives

### Requirement: The owner sees and removes the link

Settings MUST show whether a Telegram account is linked, with its name, also while the installation has no
bot or has not reached it. Before the owner links, Settings
MUST say that Telegram can read the messages and that the link is private. When the owner removes the
link, the next message from that account MUST start nothing, and the bot MUST send no more replies.

#### Scenario: The owner removes the link

- **WHEN** the owner removes the link while a Run of a Telegram message is live
- **THEN** the Run continues, and its reply does not go to Telegram

#### Scenario: Another owner

- **WHEN** user B reads or removes the Telegram link of user A
- **THEN** user B sees no link, and the link of user A stays
